import type { Node } from "@xyflow/react";
import type { WorkflowNodeData, ApiParameterConfig, ApiParameterValue, ApiEndpointConfig, ApiAuthConfig } from "../nodes/WorkflowNodes";

type NodeConfigPanelProps = {
    node: Node<WorkflowNodeData> | null;
    onUpdate: (
        nodeId: string,
        updates: Partial<WorkflowNodeData>
    ) => void;
    onDelete: (nodeId: string) => void;
};


// Turns any value into a string you can show inside a <pre>
function formatJson(value: unknown) {
    if (value === undefined || value === null) {
        return "Not specified";
    }

    if (typeof value === "string") {
        return value;
    }

    return JSON.stringify(value, null, 2);
}


// Finds an example value for an API parameter
function getParameterExample(parameter: ApiParameterConfig) {
    if (parameter.example !== undefined) {
        return parameter.example;
    }

    if (parameter.schema && typeof parameter.schema === "object" && "example" in parameter.schema) {
        return parameter.schema.example;
    }

    return undefined;
}

function getParameterValue(parameterValues: ApiParameterValue[] | undefined, parameter: ApiParameterConfig): string {
    const exisitingValue = parameterValues?.find(
        (item) => 
            item.name === parameter.name && 
            item.in === parameter.in
    )?.value ?? "";

    return exisitingValue;
}

function setParameterValue(parameterValues: ApiParameterValue[] | undefined, parameter: ApiParameterConfig, value: string): ApiParameterValue[] {
    const current = parameterValues ?? [];

    const isMatch = (item: ApiParameterValue) => item.name === parameter.name && item.in === parameter.in;

    // 1. Entry already exists -> replace it 
    if (current.some(isMatch)) {
        return current.map((item) =>
            isMatch(item) ? { ...item, value } : item
        );
    }

    // 2. No entry yet -> add on
    return [ ...current, { name: parameter.name, in: parameter.in, value}]
}

// Pulls schema.type out of the loosely typed schema 
function getSchemaType(parameter: ApiParameterConfig): string | undefined {
    if (
        parameter.schema &&
        typeof parameter.schema === "object" &&
        "type" in parameter.schema
    ) {
        return String(parameter.schema.type);
    }

    return undefined;
}


// Generates a JSON example from an OpenAPI request body definition.
function getRequestBodyExample(requestBody: unknown): string {
    // Make sure we have a valid request body object to inspect.
    if (!requestBody || typeof requestBody !== "object") {
        return "{}";
    }

    // Describe the parts of the OpenAPI structure we need.
    // We use this type because requestBody is currently typed as unknown.
    const body = requestBody as {
        content?: Record<string, {
            example?: unknown;
            examples?: Record<string, { value?: unknown }>;
            schema?: {
                example?: unknown;
                properties?: Record<string, {
                    example?: unknown;
                    type?: string;
                }>;
            };
        }>;
    };

    // OpenAPI request bodies can support multiple content types,
    // such as application/json or application/xml.
    // For now, we use the first available content type.
    const contentType = Object.keys(body.content ?? {})[0];

    // Get the definition for that content type.
    const content = contentType
        ? body.content?.[contentType]
        : undefined;

    // Look for an example provided directly by the API specification.
    // Priority:
    // 1. A direct example on the content type.
    // 2. The first entry in the examples object.
    // 3. An example defined on the schema itself.
    const example =
        content?.example ??
        Object.values(content?.examples ?? {})[0]?.value ??
        content?.schema?.example;

    // If an example exists, convert it into formatted JSON.
    // JSON.stringify with null, 2 makes it easier to read in the textarea.
    if (example !== undefined) {
        return JSON.stringify(example, null, 2);
    }

    // If there isn't a complete example, check whether the schema
    // defines individual properties (e.g. name, email, age).
    const properties = content?.schema?.properties;

    if (properties) {
        // Build an example object using the schema's properties.
        const generatedExample: Record<string, unknown> = {};

        // Go through each property defined in the schema.
        for (const [key, property] of Object.entries(properties)) {
            // Prefer an explicitly provided example for this property.
            if (property.example !== undefined) {
                generatedExample[key] = property.example;
            } else {
                // Otherwise, generate a basic placeholder based on its type.
                switch (property.type) {
                    case "string":
                        generatedExample[key] = "";
                        break;

                    case "number":
                    case "integer":
                        generatedExample[key] = 0;
                        break;

                    case "boolean":
                        generatedExample[key] = false;
                        break;

                    // Use null when the property has an unsupported
                    // or unspecified type.
                    default:
                        generatedExample[key] = null;
                }
            }
        }

        // Convert the generated object into formatted JSON.
        return JSON.stringify(generatedExample, null, 2);
    }

    // No examples or properties were available, so return an empty JSON object.
    return "{}";
}

function isValidJson(value: string): boolean {
    try {
        JSON.parse(value);
        return true;
    } catch (error) {
        return false;
    }
}

type SupportedSecurityScheme = {
    name: string;
    type: "apiKey" | "bearer" | "basic";
    apiKeyName?: string;
};

type SupportedSecurityRequirement = {
    id: string;
    schemes: SupportedSecurityScheme[];
};

function getSupportedSecurityRequirements(
    apiEndpoint: ApiEndpointConfig
): SupportedSecurityRequirement[] {
    const { security, securitySchemes } = apiEndpoint;

    if (!security || !securitySchemes) return [];

    return security.flatMap((requirement, index) => {
        const schemeNames = Object.keys(requirement);

        if (schemeNames.length === 0) return [];

        const schemes: SupportedSecurityScheme[] = [];

        for (const schemeName of schemeNames) {
            const scheme = securitySchemes[schemeName];

            if (!scheme) return [];

            if (scheme.type === "apiKey") {
                schemes.push({
                    name: schemeName,
                    type: "apiKey" as const,
                    apiKeyName:
                        "name" in scheme && typeof scheme.name === "string"
                            ? scheme.name
                            : undefined,
                });
                continue;
            }

            if (
                scheme.type === "http" &&
                "scheme" in scheme &&
                typeof scheme.scheme === "string"
            ) {
                const authType = scheme.scheme.toLowerCase();

                if (authType === "bearer" || authType === "basic") {
                    schemes.push({
                        name: schemeName,
                        type: authType as "bearer" | "basic",
                    });
                    continue;
                }
            }
            
            // Don't expose a requirement if any of its schemes are unsupported.
            return [];
        }

        return [{
            id: String(index),
            schemes,
        }];
    });
}

function NodeConfigPanel({
    node,
    onUpdate,
    onDelete,
}: NodeConfigPanelProps) {
    if (!node) {
        return (
            <aside className="config-panel">
                <h2>Node Configuration</h2>

                <p className="config-empty">
                    Select a node on the canvas to congifure it.
                </p>
            </aside>
        );
    }

    const data = node.data;
    const endpoint = data.apiEndpoint;
    const parameterLocations = ["path", "query", "header", "cookie"] as const; 
    // `as const` makes this a tuple of literal types instead of string[] (matters when you compare it against parameter.in)

    const handleParameterChange = (parameter: ApiParameterConfig, value: string) => {
        onUpdate(node.id, {
            parameterValues: setParameterValue(data.parameterValues, parameter, value),
        });
    }

    const securityRequirements = endpoint
        ? getSupportedSecurityRequirements(endpoint)
        : [];

    const selectedRequirement = securityRequirements.find(
        (requirement) =>
            requirement.schemes.length === (data.authConfigs?.length ?? 0) &&
            requirement.schemes.every((scheme) =>
                data.authConfigs?.some(
                    (config) => config.schemeName === scheme.name
                )
            )
    ) ?? securityRequirements[0]; // If no existing authentication configuration matches, the first available requirement is selected.

    return (
        <aside className="config-panel">
            <div className="config-header">
                <div>
                    <span className="config-eyebrow">
                        NODE SETTINGS
                    </span>
                    <h2>{data.label}</h2>
                </div>

                <button
                    className="delete-button"
                    onClick={() => onDelete(node.id)}
                    aria-label="Delete selected node"
                    title="Delete node"
                >
                    Delete
                </button>
            </div>

            <div className="config-field">
                <label htmlFor="node-label" className="node-label">Display Name</label>

                <input 
                    id="node-label"
                    value={data.label}
                    onChange={(event) => 
                        onUpdate(node.id, {
                            label: event.target.value,
                        })
                    }
                    maxLength={80}
                />
            </div>

            {data.nodeType === "httpRequest" && (
                <>
                    <div className="config-section">
                        <h3>Request</h3>

                        {endpoint && (
                            <p className="field-hint">
                                Imported from {endpoint.integrationName}
                            </p>
                        )}

                        <div className="config-field">
                            <label htmlFor="http-method">
                                HTTP Method
                            </label>

                            <select
                                id="http-method"
                                value={data.method ?? "GET"}
                                onChange={(event) => {
                                    onUpdate(node.id, {
                                        method: event.target.value as WorkflowNodeData["method"],
                                    })
                                }}
                            >
                                <option value="GET">GET</option>
                                <option value="POST">POST</option>
                                <option value="PUT">PUT</option>
                                <option value="DELETE">DELETE</option>
                                <option value="PATCH">PATCH</option>
                            </select>
                        </div>

                        <div className="config-field">
                            <label htmlFor="http-url">Request URL</label>

                            <input
                                id="http-url"
                                type="url"
                                placeholder="https://api.example.com/data"
                                value={data.url ?? ""}
                                onChange={(event) => {
                                    onUpdate(node.id, {
                                        url: event.target.value,
                                    })
                                }}
                            />
                        </div>

                        {endpoint && (
                            <>
                                <div className="config-field">
                                    <label>Base URL</label>
                                    <code>{endpoint.baseUrl}</code>
                                </div>

                                <div className="config-field">
                                    <label>Endpoint Path</label>
                                    <code>{endpoint.path}</code>
                                </div>

                                {endpoint.operationId && (
                                    <div className="config-field">
                                        <label>Operation ID</label>
                                        <code>{endpoint.operationId}</code>
                                    </div>
                                )}

                                {endpoint.description && (
                                    <div className="config-field">
                                        <label>Description</label>
                                        <code>{endpoint.description}</code>
                                    </div>
                                )}
                            </>
                        )}
                    </div>

                    {/* Parameters */}
                    {endpoint && (
                        <div className="config-section">
                            <h3>Parameters</h3>

                            {endpoint.parameters.length === 0 ? (
                                <p className="config-help">
                                    This endpoint has no parameters.
                                </p>
                            ) : (
                                parameterLocations.map((location) => {
                                    const parameters = 
                                        endpoint.parameters.filter(
                                            (parameter) => parameter.in === location
                                        );

                                    if (parameters.length === 0) {
                                        return null;
                                    }

                                    return (
                                        <div className="config-subsection" key={location}>
                                            <h4>{location.charAt(0).toUpperCase() + location.slice(1)}</h4>

                                            {parameters.map((parameter) => {
                                                const inputId = `param-${parameter.in}-${parameter.name}`;
                                                const example = getParameterExample(parameter);
                                                const schemaType = getSchemaType(parameter);
                                                return (
                                                    <div className="config-detail" key={`${parameter.in}-${parameter.name}`}>
                                                        <div className="config-detail-header">
                                                            <label htmlFor={inputId}>
                                                                <strong>{parameter.name}</strong>
                                                                {parameter.required && (
                                                                    <span className="required-marker" aria-hidden="true">{" "}*</span>
                                                                )}
                                                            </label>
                                                            <span className={parameter.required ? "required-badge" : undefined}>{parameter.required ? "Required" : "Optional"}</span>
                                                        </div>
                                                        {parameter.description && (
                                                            <p>{parameter.description}</p>
                                                        )}
                                                        {parameter.deprecated && (
                                                            <p className="field-hint">Deprecated</p>
                                                        )}
                                                        <p className="field-hint">Type: {schemaType ?? "Not specified"}</p>
                                                        <input
                                                            id={inputId}
                                                            type={
                                                                schemaType === "integer" || schemaType === "number"
                                                                    ? "number"
                                                                    : "text"
                                                            }
                                                            value={getParameterValue(data.parameterValues, parameter)}
                                                            onChange={(event) => 
                                                                handleParameterChange(parameter, event.target.value)
                                                            }
                                                            required={parameter.required}
                                                            placeholder={
                                                                example === undefined
                                                                    ? undefined
                                                                    : typeof example === "string"
                                                                        ? example
                                                                        : JSON.stringify(example)
                                                            }
                                                        />
                                                        {example !== undefined && <pre>{formatJson(example)}</pre>}
                                                    </div>
                                                )
                                            })}
                                        </div>
                                    );
                                })
                            )}
                        </div>
                    )}
                </>
            )}

            {/* Request body */}
            {endpoint?.requestBody !== undefined && (
                <div className="config-section">
                    <h3>Request Body</h3>
                    <textarea
                        value={
                            data.requestBodyValue !== undefined
                                ? data.requestBodyValue 
                                : getRequestBodyExample(endpoint.requestBody)
                        }
                        onChange={(event) =>
                            onUpdate(node.id, {
                                requestBodyValue: event.target.value,
                            })
                        }
                        rows={10}
                        spellCheck={false}
                        placeholder="Enter JSON request body..."
                    />
                    {!isValidJson(
                         data.requestBodyValue !== undefined
                                ? data.requestBodyValue 
                                : getRequestBodyExample(endpoint.requestBody)
                    ) && (
                        <p className="error-message">Invalid JSON. Please check your request body.</p>
                    )}
                </div>
            )}

            {/* Authentication */}
            {endpoint && (
                <div className="config-section">
                    <h3>Authentication</h3>
  
                    {securityRequirements.length > 0 ? (
                        <div className="config-subsection">
                            <div className="config-field">
                                <label htmlFor="auth-scheme">Authentication Method</label>

                                <select
                                    id="auth-scheme"
                                    value={selectedRequirement?.id ?? ""}
                                    onChange={(event) => {
                                        const selected = securityRequirements.find(
                                            (requirement) => requirement.id === event.target.value
                                        );

                                        if (!selected) return;

                                        const existingConfigs = data.authConfigs ?? [];

                                        onUpdate(node.id, {
                                            authConfigs: selected.schemes.map((scheme) => 
                                                existingConfigs.find(
                                                    (config) => config.schemeName === scheme.name
                                                ) ?? {
                                                    type: scheme.type,
                                                    schemeName: scheme.name,
                                                }
                                            ),
                                        });
                                    }}
                                >
                                    {securityRequirements.map((requirement) => (
                                        <option key={requirement.id} value={requirement.id}>
                                            {requirement.schemes.map((scheme) => scheme.name).join(" + ")}
                                        </option>
                                    ))}
                                </select>
                            </div>

                            {selectedRequirement?.schemes.map((scheme) => {
                                const authConfig = data.authConfigs?.find(
                                    (config) => config.schemeName === scheme.name
                                );

                                const updateAuthConfig = (
                                    updates: Partial<ApiAuthConfig>
                                ) => {
                                    const currentConfigs = data.authConfigs ?? [];

                                    const existingConfig = currentConfigs.find(
                                        (config) => config.schemeName === scheme.name
                                    );

                                    onUpdate(node.id, {
                                        authConfigs: existingConfig
                                            ? currentConfigs.map((config) => // Config exists: Updates the matching authentication configuration.
                                                config.schemeName === scheme.name
                                                    ? { ...config, ...updates }
                                                    : config
                                            )
                                            : [ // Config doesn't exist: Creates a new configuration and stores the value being typed.
                                                ...currentConfigs,
                                                {
                                                    type: scheme.type,
                                                    schemeName: scheme.name,
                                                    ...updates,
                                                },
                                            ],
                                    });
                                };

                                return (
                                    <div key={scheme.name} className="config-subsection">
                                        <h4>{scheme.name}</h4>

                                        {scheme.type === "apiKey" && (
                                            <div className="config-field">
                                                <label>API Key</label>
                                                <input
                                                    type="password"
                                                    value={authConfig?.value ?? ""}
                                                    onChange={(event) =>
                                                        updateAuthConfig({ value: event.target.value })
                                                    }
                                                    placeholder="Enter API key"
                                                />
                                            </div>
                                        )}

                                        {scheme.type === "bearer" && (
                                            <div className="config-field">
                                                <label>Bearer Token</label>
                                                <input
                                                    type="password"
                                                    value={authConfig?.value ?? ""}
                                                    onChange={(event) =>
                                                        updateAuthConfig({ value: event.target.value })
                                                    }
                                                    placeholder="Enter bearer token"
                                                />
                                            </div>
                                        )}

                                        {scheme.type === "basic" && (
                                            <>
                                                <div className="config-field">
                                                    <label>Username</label>
                                                    <input
                                                        value={authConfig?.username ?? ""}
                                                        onChange={(event) =>
                                                            updateAuthConfig({ username: event.target.value })
                                                        }
                                                        placeholder="Enter username"
                                                    />
                                                </div>

                                                <div className="config-field">
                                                    <label>Password</label>
                                                    <input
                                                        type="password"
                                                        value={authConfig?.password ?? ""}
                                                        onChange={(event) =>
                                                            updateAuthConfig({ password: event.target.value })
                                                        }
                                                        placeholder="Enter password"
                                                    />
                                                </div>
                                            </>
                                        )}
                                    </div>
                                );
                            })}
                        </div>
                    ) : (
                        <p className="config-help">
                            {endpoint.security?.length
                                ? "This endpoint requires an authentication method that is not currently supported."
                                : "No authentication required."}
                        </p>
                    )}
                </div>
            )}
            
            {/* Responses */}
            {endpoint && (
                <div className="config-section">
                    <h3>Responses</h3>
                    {Object.keys(endpoint.responses).length === 0 ? (
                        <p className="config-help">No response definitions.</p>
                    ) : (
                        Object.entries(endpoint.responses).map(([status, response]) => (
                            <div className="config-detail" key={status}>
                                <strong>{status}</strong>
                                {response && typeof response === "object" && "description" in response ? (
                                    <p>{String(response.description)}</p>
                                ) : null}

                                <details>
                                    <summary>View response details</summary>

                                    <pre>{formatJson(response)}</pre>
                                </details>
                            </div>
                        ))
                    )}
                </div>
            )} 

            {data.nodeType === "manualTrigger" && (
                <p className="config-help">
                    This node starts the workflow when you run it manually.
                </p>
            )}

            {data.nodeType === "logOutput" && (
                <p className="config-help">
                    This node will display the output from the preceding step when workflow execution is implemented.
                </p>
            )}

            <div className="config-metadata">
                <span>Node ID</span>
                <code>{node.id}</code>
            </div>
        </aside>
    );
}

export default NodeConfigPanel;