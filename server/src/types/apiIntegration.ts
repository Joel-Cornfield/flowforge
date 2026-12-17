import { OpenAPIV3 } from "openapi-types";

export type HttpMethod =
    | "GET"
    | "POST"
    | "PUT"
    | "PATCH"
    | "DELETE"
    | "OPTIONS"
    | "HEAD"
    | "TRACE";

export interface ApiEndpoint {
    method: HttpMethod;
    path: string;
    summary: string;
    operationId?: string;
    parameters?: unknown[];
    requestBody?: unknown;
    responses?: unknown;
    security?: OpenAPIV3.SecurityRequirementObject[];
    securitySchemes?: Record<
        string,
        OpenAPIV3.SecuritySchemeObject | OpenAPIV3.ReferenceObject
    >;
}