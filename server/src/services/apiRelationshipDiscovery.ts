import { ApiEndpoint } from "../types/apiIntegration";
import { OpenAPIV3 } from "openapi-types";

export interface EndpointInput {
    name: string;
    location: "path" | "query" | "header" | "cookie" | "body";
    required: boolean;
    schema?: unknown;
}

export interface EndpointOutput {
    name: string;
    schema?: unknown;
    statusCode: string;
    resourceName?: string;
}

export interface NormalisedEndpoint {
    method: string;
    path: string;
    operationId?: string;
    summary: string;
    inputs: EndpointInput[];
    outputs: EndpointOutput[];
}

export interface EndpointRelationship {
    id: string;

    sourceEndpointId: string;
    targetEndpointId: string;

    sourceOperationId?: string;
    targetOperationId?: string;

    sourceMethod: string;
    targetMethod: string;

    sourcePath: string;
    targetPath: string;

    outputName: string;
    outputStatusCode: string;

    inputName: string;
    inputLocation: EndpointInput["location"];
    inputRequired: boolean;

    confidence: number;
}

function getEndpointId(endpoint: NormalisedEndpoint): string {
    return endpoint.operationId ??
        `${endpoint.method.toUpperCase()}:${endpoint.path}`;
}

const PARAMETER_LOCATIONS = ["path", "query", "header", "cookie"] as const;
type ParameterLocation = (typeof PARAMETER_LOCATIONS)[number];

function isParameterLocation(value: unknown): value is ParameterLocation {
    return (
        typeof value === "string" &&
        (PARAMETER_LOCATIONS as readonly string[]).includes(value)
    );
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parameterToInput(parameter: unknown): EndpointInput | undefined {
    if (!isRecord(parameter)) {
        return undefined;
    }

    const { name, in: location, required, schema } = parameter;

    if (typeof name !== "string" || !isParameterLocation(location)) {
        return undefined;
    }

    return {
        name,
        location,
        // OpenAPI requires path parameters to be required; others default to false 
        required: location === "path" || required === true,
        ...(schema !== undefined && {schema}),
    };
}

function extractInputs(parameters: unknown[]): EndpointInput[] {
    return parameters
        .map(parameterToInput)
        .filter((input): input is EndpointInput => input !== undefined);
}

function extractBodyInputs(requestBody: unknown): EndpointInput[] {
    if (!isRecord(requestBody)) {
        return [];
    }

    if (!isRecord(requestBody["content"])) {
        return [];
    }

    const jsonContent = Object.entries(requestBody["content"]).find(
        ([mediaType]) => mediaType === "application/json"
    );

    if (!jsonContent) {
        return [];
    }

    // Extract media type's value (the object containing the schema)
    const mediaTypeObject = jsonContent[1];

    if (!isRecord(mediaTypeObject)) {
        return [];
    }

    const schema = mediaTypeObject.schema;

    if (!isRecord(schema) || schema.type !== "object") {
        return [];
    }

    const properties = schema.properties;
    
    if (!isRecord(properties)) {
        return [];
    }

    const requiredArray: string[] = Array.isArray(schema.required)
        ? schema.required.filter(
            (item): item is string => typeof item === "string"
        )
        : [];

    return Object.entries(properties).map(
        ([name, propertySchema]) => ({
            name,
            location: "body",
            required: requiredArray.includes(name),
            schema: propertySchema,
        })
    )
}

export function resolveSchemaReference(
    schema: unknown,
    specification: OpenAPIV3.Document
): unknown {
    if (!isRecord(schema)) return schema;
    
    if (typeof schema.$ref !== "string") return schema;

    if (!schema.$ref.startsWith("#/components/schemas/")) return schema;

    const schemaName = schema.$ref.split("/").pop();

    if (!schemaName) return schema;

    return specification.components?.schemas?.[schemaName] ?? schema;
}

function extractSchemaProperties(
    schema: unknown,
    statusCode: string,
    specification: OpenAPIV3.Document,
    parentPath?: string,
    visitedRefs: Set<string> = new Set(),
    resourceName?: string,
): EndpointOutput[] {
    const currentVisitedRefs = new Set(visitedRefs);
    let resName: string | undefined = resourceName || undefined;

    if (isRecord(schema) && typeof schema.$ref === "string") {
        if (currentVisitedRefs.has(schema.$ref)) {
            return [];
        }

        currentVisitedRefs.add(schema.$ref);

        if (resName === undefined) {
            resName = schema.$ref.split("/").pop();
        }
    }

    const resolvedSchema = resolveSchemaReference(schema, specification);

    if (!isRecord(resolvedSchema)) return [];

    if (resolvedSchema.type === "object") {
        if (isRecord(resolvedSchema.properties)) {
            return Object.entries(resolvedSchema.properties).flatMap(
                ([name, propertySchema]) => {
                    const fullName = parentPath
                        ? `${parentPath}.${name}`
                        : name;

                    const output: EndpointOutput = {
                        name: fullName,
                        schema: propertySchema,
                        statusCode,
                        resourceName: resName,
                    };

                    let recursiveOutput: EndpointOutput[] = [];

                    if (isRecord(propertySchema)) {
                        recursiveOutput = extractSchemaProperties(
                            propertySchema,
                            statusCode,
                            specification,
                            fullName,
                            currentVisitedRefs,
                            resName,
                        );
                    }

                    return [output, ...recursiveOutput];
                }
            );
        }
    }

    if (resolvedSchema.type === "array") {
        if (isRecord(resolvedSchema.items)) {
            return extractSchemaProperties(
                resolvedSchema.items,
                statusCode,
                specification,
                parentPath,
                currentVisitedRefs,
                resName,
            );
        }
    }

    return [];
}

function extractResponseOutputs(responses: unknown, specification: OpenAPIV3.Document): EndpointOutput[] {
    if (!isRecord(responses)) {
        return [];
    }

    const results: EndpointOutput[] = [];

    for (const [statusCode, response] of Object.entries(responses)) {
        if (!isRecord(response)) continue;
        
        if (!isRecord(response["content"])) continue;

        const jsonContent = Object.entries(response["content"]).find(
            ([mediaType]) => mediaType === "application/json"
        );

        if (!jsonContent) continue;

        const mediaTypeObject = jsonContent[1];

        if (!isRecord(mediaTypeObject)) continue;

        const schema = mediaTypeObject.schema;

        const outputs = extractSchemaProperties(schema, statusCode, specification);

        results.push(...outputs);
    }

    return results;
}

export function normaliseEndpoint(
    endpoint: ApiEndpoint,
    specification: OpenAPIV3.Document
): NormalisedEndpoint {
    return {
        method: endpoint.method,
        path: endpoint.path,
        operationId: endpoint.operationId,
        summary: endpoint.summary,
        inputs: [
            ...extractInputs(endpoint.parameters ?? []),
            ...extractBodyInputs(endpoint.requestBody),
        ],
        outputs: extractResponseOutputs(endpoint.responses, specification),
    }
}

function normalisePropertyName(name: string): string {
    return name.replace(/[^A-Za-z0-9]/g, "").toLowerCase();
}

function normaliseResourceName(name: string): string {
    const normalised = normalisePropertyName(name);

    if (normalised.endsWith("ies")) {
        return normalised.slice(0, -3) + "y";
    }

    // Handle common plural endings such as addresses, classes and boxes.
    if (/(sses|shes|ches|xes|zes)$/.test(normalised)) {
        return normalised.slice(0, -2);
    }

    // Avoid removing the s from singular words like status and analysis.
    if (
        normalised.endsWith("s") &&
        !/(ss|us|is)$/.test(normalised)
    ) {
        return normalised.slice(0, -1);
    }

    return normalised;
}

function isGenericId(name: string): boolean {
    return normalisePropertyName(name) === "id";
}

export function isMatchingOutputToInput(
    output: EndpointOutput,
    input: EndpointInput
): boolean {
    const outputName = normalisePropertyName(output.name);
    const inputName = normalisePropertyName(input.name);

    // Exact property name match
    if (outputName === inputName) return true;

    // Resource-aware ID matching
    if (isGenericId(outputName) && output.resourceName) {
        const resourceName = normaliseResourceName(output.resourceName);

        return inputName === `${resourceName}id`;
    }

    // Fall back to generic ID matching
    return (
        (isGenericId(outputName) && inputName.endsWith("id")) ||
        (isGenericId(inputName) && outputName.endsWith("id"))
    );
}

function calculateMatchConfidence(
    output: EndpointOutput,
    input: EndpointInput
): number {
    const outputName = normalisePropertyName(output.name);
    const inputName = normalisePropertyName(input.name);

    // Exact property name match.
    if (outputName === inputName) {
        return 0.95;
    }

    // Resource-aware ID match.
    if (isGenericId(outputName) && output.resourceName) {
        const resourceName = normaliseResourceName(output.resourceName);

        if (inputName === `${resourceName}id`) {
            return 0.9;
        }
    }

    // Generic ID fallback.
    if (
        (isGenericId(outputName) && inputName.endsWith("id")) ||
        (isGenericId(inputName) && outputName.endsWith("id"))
    ) {
        return 0.7;
    }

    return 0;
}

function getSchemaType(schema: unknown): string | undefined {
    if (!isRecord(schema)) return undefined;

    if (typeof schema.type === "string") return schema.type;

    return undefined;
}

function areSchemaTypesCompatible(
    output: EndpointOutput,
    input: EndpointInput
): boolean {
    const outputType = getSchemaType(output.schema);
    const inputType = getSchemaType(input.schema);

    if (!outputType || !inputType) return true;

    if (outputType === "integer" && inputType === "number") return true;

    if (outputType === "number" && inputType === "integer") return false;

    return outputType === inputType;
}

export function discoverRelationshipsBetweenEndpoints(
    source: NormalisedEndpoint, // the endpoint that produces data (its outputs).
    target: NormalisedEndpoint // the endpoint that might consume that data (its inputs).
): EndpointRelationship[] {
    const matches: EndpointRelationship[] = [];
    const seenRelationships = new Set<string>();

    const sourceEndpointId = getEndpointId(source);
    const targetEndpointId = getEndpointId(target);

    for (const output of source.outputs) {
        for (const input of target.inputs) {
            if (
                !isMatchingOutputToInput(output, input) ||
                !areSchemaTypesCompatible(output, input)
            ) {
                continue;
            }

            // Build a unique key for this relationship.
            const relationshipKey = [
                sourceEndpointId,
                targetEndpointId,
                output.statusCode,
                output.name,
                input.location,
                input.name,
            ].join("|");

            // Prevent duplicate relationships.
            if (seenRelationships.has(relationshipKey)) {
                continue;
            }

            seenRelationships.add(relationshipKey);

            matches.push({
                id: relationshipKey,

                sourceEndpointId,
                targetEndpointId,

                sourceOperationId: source.operationId,
                targetOperationId: target.operationId,

                sourceMethod: source.method,
                targetMethod: target.method,

                sourcePath: source.path,
                targetPath: target.path,

                outputName: output.name,
                outputStatusCode: output.statusCode,

                inputName: input.name,
                inputLocation: input.location,
                inputRequired: input.required,

                confidence: calculateMatchConfidence(output, input),
            });
        }
    }

    return matches;
}

export function discoverAllRelationships(
    endpoints: NormalisedEndpoint[]
): EndpointRelationship[] {
    const relationships: EndpointRelationship[] = [];

    for (const source of endpoints) {
        for (const target of endpoints) {
            // Don't compare an endpoint against itself.
            if (getEndpointId(source) === getEndpointId(target)) {
                continue;
            }

            const matches = discoverRelationshipsBetweenEndpoints(
                source,
                target
            );

            relationships.push(...matches);
        }
    }

    return relationships;
}