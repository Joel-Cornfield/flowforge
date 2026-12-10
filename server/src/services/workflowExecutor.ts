type NodeType = "manualTrigger" | "httpRequest" | "logOutput";

interface WorkflowNode {
    id: string;
    type?: string;
    data: {
        nodeType?: NodeType;
        label?: string;
        url?: string;
        method?: string;
        parameterValues?: ApiParameterValue[];
        requestBodyValue?: string;
        authConfigs?: ApiAuthConfig[];
        apiEndpoint?: {
            parameters: ApiParameterConfig[];
            security?: Array<Record<string, string[]>>;
            securitySchemes?: Record<string, ApiSecurityScheme>;
        };
    };
}

interface ApiAuthConfig {
    type: "apiKey" | "bearer" | "basic";
    schemeName: string;
    value?: string;
    username?: string;
    password?: string;
}

interface ApiSecurityScheme {
    type: string;
    name?: string;
    in?: string;
    scheme?: string;
}

interface WorkflowEdge {
    source: string;
    target: string;
}

interface NodeResult { // one per node run
    nodeId: string;
    nodeType: NodeType;
    status: "success" | "failed";
    output?: unknown;
    error?: string;
    durationMs: number;
}

interface ExecutionResult { // whole run
    status: "success" | "failed";
    startedAt: string;
    finishedAt: string;
    nodeResults: NodeResult[];
    error?: string;
}

export interface ExecutionEvent {
    nodeId: string;
    nodeType: NodeType;
    status: "running" | "success" | "failed";
    output?: unknown;
    error?: string;
    durationMs?: number;
}

interface ApiParameterValue {
    name: string;
    in: "path" | "query" | "header" | "cookie";
    value: string;
}

interface ApiParameterConfig {
    name: string;
    in: "path" | "query" | "header" | "cookie";
    required?: boolean;
}

function getNodeType(node: WorkflowNode): NodeType {
    const nodeType = node.data.nodeType ?? node.type;

    if (
        nodeType !== "manualTrigger" &&
        nodeType !== "httpRequest" &&
        nodeType !== "logOutput"
    ) {
        throw new Error(`Unsupported node type: ${nodeType ?? "unknown"}`)
    }

    return nodeType;
}

function applyPathParameters(url: string, parameterValues: ApiParameterValue[] | undefined): string {
    let result = url;
    
    for (const item of parameterValues ?? []) {
        if (item.in !== "path") continue;

        const placeholder = `{${item.name}}`
        const encoded = encodeURIComponent(item.value);

        result = result.replaceAll(placeholder, encoded);
    }

    // After the loop: any {placeholder} still in the string had no value
    const leftover = result.match(/\{([^}]+)\}/g);

    if (leftover) {
        const names = leftover.map((placeholder) => placeholder.slice(1, -1));
        throw new Error(
            `Missing value for path parameter(s): ${names.join(", ")}`
        );
    }

    return result;
}

function applyQueryParameters(url: string, parameterValues?: ApiParameterValue[]): URL {
    let parsedUrl = new URL(url);

    for (const item of parameterValues ?? []) {
        if (item.in !== "query") continue;

        parsedUrl.searchParams.set(item.name, item.value);
    }

    return parsedUrl;
}

function validateRequiredParameters(parameters: ApiParameterConfig[], parameterValues: ApiParameterValue[] = []): void {
    for (const item of parameters) {
        if (!item.required) continue;

        // Cookie parameters aren't supported by the executor yet.
        if (item.in === "cookie") continue;

        const configuredValue = parameterValues.find(
            (value) => 
                value.name === item.name && 
                value.in === item.in
        );

        if (!configuredValue || configuredValue.value.trim() === "") {
            throw new Error(
                `Missing required ${item.in} parameter: ${item.name}`
            );
        }
    }
}

function applyHeaderParameters(parameterValues?: ApiParameterValue[]) {
    const headers = new Headers();

    for (const item of parameterValues ?? []) {
        if (item.in !== "header") continue;

        headers.set(item.name, item.value);
    }

    return headers;
}

function applyAuthentication(
    url: URL,
    headers: Headers,
    authConfigs: ApiAuthConfig[] | undefined,
    securitySchemes: Record<string, ApiSecurityScheme> | undefined,
    security: Array<Record<string, string[]>> | undefined,
): void {
    if (!authConfigs || authConfigs.length === 0) {
        if (security && security.length > 0) {
            throw new Error("This endpoint requires authentication.");
        }
        return;
    }

    if (!security || security.length === 0) {
        throw new Error("This endpoint does not require authentication.");
    }

    const selectedSchemeNames = new Set(
        authConfigs.map((config) => config.schemeName)
    )

    const isAllowed = security.some((requirement) => {
        const requiredSchemeNames = Object.keys(requirement);

        return (
            requiredSchemeNames.length === selectedSchemeNames.size &&
            requiredSchemeNames.every((name) => selectedSchemeNames.has(name))
        );
    });

    if (!isAllowed) {
        throw new Error(
            "The selected authentication schemes do not match an allowed security requirement."
        );
    }

    for (const authConfig of authConfigs) {
        const scheme = securitySchemes?.[authConfig.schemeName];

        if (!scheme) {
            throw new Error(
                `Security scheme "${authConfig.schemeName}" not found.`
            );
        }

        if (authConfig.type === "apiKey") {
            if (scheme.type !== "apiKey") {
                throw new Error(
                    `Security scheme "${authConfig.schemeName}" is not an API key scheme.`
                );
            }

            if (!authConfig.value?.trim()) {
                throw new Error("API key value is required.");
            }

            if (!scheme.name || !scheme.in) {
                throw new Error("API key security scheme is missing its name or location.");
            }

            if (scheme.in === "header") {
                headers.set(scheme.name, authConfig.value);
            } else if (scheme.in === "query") {
                url.searchParams.set(scheme.name, authConfig.value);
            } else {
                throw new Error(`Unsupported API key location: ${scheme.in}`);
            }
        } else if (authConfig.type === "bearer") {
            if (scheme.type !== "http" || scheme.scheme?.toLowerCase() !== "bearer") {
                throw new Error(
                    `Security scheme "${authConfig.schemeName}" is not a bearer scheme.`
                );
            }

            if (!authConfig.value?.trim()) {
                throw new Error("Bearer token value is required.");
            }

            headers.set("Authorization", `Bearer ${authConfig.value}`);
        } else if (authConfig.type === "basic") {
            if (scheme.type !== "http" || scheme.scheme?.toLowerCase() !== "basic") {
                throw new Error(
                    `Security scheme "${authConfig.schemeName}" is not a basic authentication scheme.`
                );
            }

            if (url.protocol !== "https:") {
                throw new Error("Basic authentication requires an HTTPS connection.");
            }

            if (!authConfig.username || !authConfig.password) {
                throw new Error("Basic authentication requires a username and password.");
            }

            const credentials = `${authConfig.username}:${authConfig.password}`;
            const encodedCredentials = Buffer.from(credentials).toString("base64");

            headers.set("Authorization", `Basic ${encodedCredentials}`);
        }
    }
}

function getExecutionOrder(nodes: WorkflowNode[], edges: WorkflowEdge[]): WorkflowNode[] {
    if (nodes.length === 0) { 
        throw new Error("The workflow has no nodes.");
    }

    // nodeMap: Map<id, node>
    const nodeMap = new Map(nodes.map((node) => [node.id, node]));

    if (nodeMap.size !== nodes.length) {
        throw new Error("The workflow contains duplicated node IDs.");
    }

    const triggers = nodes.filter((node) => getNodeType(node) === "manualTrigger");

    if (triggers.length !== 1) {
        throw new Error("A workflow must have exactly one Manual Trigger.");
    }

    // Map of each node's outgoing connections
    // outgoing: Map<sourceId, targetId[]>
    const outgoing = new Map<string, string[]>();

    for (const edge of edges) {
        if (!nodeMap.has(edge.source) || !nodeMap.has(edge.target)) {
            throw new Error("An edge references a node that doesn't exist.");
        }

        const targets = outgoing.get(edge.source) ?? [];
        targets.push(edge.target);
        outgoing.set(edge.source, targets);
    }

    // Follow connections from manual trigger
    const orderedNodes: WorkflowNode[] = [];
    const visited = new Set<string>();

    let current: WorkflowNode | undefined = triggers[0];

    while (current) {
        if (visited.has(current.id)) {
            throw new Error("The workflow contains a cycle.");
        }
        visited.add(current.id);
        orderedNodes.push(current);

        const targets: string[] = outgoing.get(current.id) ?? [];

        if (targets.length > 1) {
            throw new Error("Branching not supported yet.");
        }

        current = targets.length === 1 
            ? nodeMap.get(targets[0])
            : undefined;
    }

    if (visited.size !== nodes.length) {
        throw new Error("Some nodes weren't reachable from the trigger.");
    }

    return orderedNodes;
}

async function executeNode(node: WorkflowNode, previousOutput: unknown): Promise<unknown> {
    const nodeType = getNodeType(node);

    switch (nodeType) {
        case "manualTrigger": 
            return {
                triggered: true,
                message: "Workflow started"
            };
        case "httpRequest": {
            const url = node.data.url;
            const method = (node.data.method ?? "GET").toUpperCase();
            
            if (!url) {
                throw new Error("HTTP Request node is missing a URL.");
            }

            if (!["GET", "POST", "PUT", "DELETE", "PATCH"].includes(method)) {
                throw new Error(`Unsupported method type: ${method}`);
            }

            let parsedRequestBody: unknown;

            if (node.data.requestBodyValue !== undefined) {
                try {
                    parsedRequestBody = JSON.parse(node.data.requestBodyValue);
                } catch (error) {
                    throw new Error("Invalid JSON in HTTP Request body.");
                }
            }

            validateRequiredParameters(
                node.data.apiEndpoint?.parameters ?? [],
                node.data.parameterValues
            );
            
            const resolvedUrl = applyPathParameters(url, node.data.parameterValues);

            const parsedUrl = applyQueryParameters(resolvedUrl, node.data.parameterValues);

            if (!["http:", "https:"].includes(parsedUrl.protocol)) {
                throw new Error("Only HTTP and HTTPS URLs are supported");
            }

            // Basic protection against requests to local services
            const hostname = parsedUrl.hostname.toLowerCase();

            if (
                hostname === "localhost" ||
                hostname === "127.0.0.1" ||
                hostname === "::1" || 
                hostname.endsWith(".local") ||
                // matches a private range (10.x, 192.168.x, 172.16-31.x)
                /^10\./.test(hostname) || 
                /^192\.168\./.test(hostname) ||
                /^172\.(1[6-9]|2\d|3[01])\./.test(hostname)
            ) {
                throw new Error("Requests to local or private addresses are blocked.");
            }

            const controller = new AbortController()
            const timeout = setTimeout(() => controller.abort(), 10000)

            // Use parsed custom body if provided, otherwise default back to previousOutput
            const payloadToSend = parsedRequestBody !== undefined ? parsedRequestBody : previousOutput;

            const headers = applyHeaderParameters(node.data.parameterValues);

            applyAuthentication(parsedUrl, headers, node.data.authConfigs, node.data.apiEndpoint?.securitySchemes, node.data.apiEndpoint?.security);

            if (!headers.has("Content-Type")) {
                headers.set("Content-Type", "application/json");
            }

            try {
                const response = await fetch(parsedUrl, {
                    method,
                    headers,
                    body: 
                        method === "POST" || method === "PUT" || method === "PATCH"
                            ? JSON.stringify(payloadToSend)
                            : undefined,
                    signal: controller.signal,
                    redirect: "error",
                });

                const contentLength = Number(
                    response.headers.get("content-length") ?? 0
                );

                if (contentLength > 1_000_000) {
                    throw new Error("HTTP response is too large (1 MB limit).");
                }

                const text = await response.text();

                if (text.length > 1_000_000) {
                    throw new Error("HTTP response is too large (1 MB limit).");
                }

                let body: unknown = text;

                try {
                    body = text ? JSON.parse(text) : null;
                } catch {
                    body = text;
                }

                if (!response.ok) {
                    throw new Error(`HTTP request failed with status: ${response.status}.`)
                }

                return {
                    status: response.status,
                    body
                }
            } finally {
                clearTimeout(timeout);
            }
        }
        case "logOutput": 
            return previousOutput;
    }
}

export async function executeWorkflow(
    nodes: WorkflowNode[], 
    edges: WorkflowEdge[],
    onProgress?: (event: ExecutionEvent) => void
): Promise<ExecutionResult> {
    const startedAt = new Date();
    const nodeResults: NodeResult[] = [];

    try {
        const orderedNodes = getExecutionOrder(nodes, edges);
        let previousOutput: unknown = null;
        
        for (const node of orderedNodes) {
            const nodeType = getNodeType(node);
            const nodeStartedAt = Date.now();

            try {
                onProgress?.({ // Emit running status before executing node
                    nodeId: node.id,
                    nodeType,
                    status: "running",
                });
                
                const output = await executeNode(node, previousOutput);
                nodeResults.push({
                    nodeId: node.id,
                    nodeType,
                    status: "success",
                    output,
                    durationMs: Date.now() - nodeStartedAt
                });

                previousOutput = output;

                onProgress?.({ // Emit success status after executing node
                    nodeId: node.id,
                    nodeType,
                    status: "success",
                    output,
                    durationMs: Date.now() - nodeStartedAt
                });
            } catch (error) {
                nodeResults.push({
                    nodeId: node.id,
                    nodeType,
                    status: "failed",
                    error: error instanceof Error 
                        ? error.message
                        : "An unexpected error occurred.",
                    durationMs: Date.now() - nodeStartedAt
                });

                onProgress?.({ // Emit failed status in case of node failure
                    nodeId: node.id,
                    nodeType,
                    status: "failed",
                    error: error instanceof Error
                        ? error.message
                        : "An unexpected error occurred.",
                    durationMs: Date.now() - nodeStartedAt
                });

                throw error; // so outer catch stops run
            }
        }
        return {
            status: "success",
            startedAt: startedAt.toISOString(),
            finishedAt: new Date().toISOString(),
            nodeResults,
        }
    } catch (error) {
        return {
            status: "failed",
            startedAt: startedAt.toISOString(),
            finishedAt: new Date().toISOString(),
            nodeResults,
            error: error instanceof Error
                ? error.message
                : "Workflow execution failed.",
        };
    }
}
