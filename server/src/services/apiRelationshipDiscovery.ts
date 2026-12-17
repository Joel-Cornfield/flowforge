import { json } from "zod";
import { ApiEndpoint } from "../types/apiIntegration";

interface EndpointInput {
    name: string;
    location: "path" | "query" | "header" | "cookie" | "body";
    required: boolean;
    schema?: unknown;
}

interface EndpointOutput {
    name: string;
    schema?: unknown;
    statusCode: string;
}

interface NormalisedEndpoint {
    method: string;
    path: string;
    operationId?: string;
    summary: string;
    inputs: EndpointInput[];
    outputs: EndpointOutput[];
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

function extractResponseOutputs(responses: unknown): EndpointOutput[] {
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

        if (!isRecord(schema) || schema.type !== "object") continue;

        const properties = schema.properties;
    
        if (!isRecord(properties)) continue;

        const outputs = Object.entries(properties).map(
            ([name, propertySchema]) => ({
                name,
                schema: propertySchema,
                statusCode,
            })
        );

        results.push(...outputs);
    }

    return results;
}

export function normaliseEndpoint(
    endpoint: ApiEndpoint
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
        outputs: extractResponseOutputs(endpoint.responses),
    }
}