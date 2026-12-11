import { request } from "./workflowApi";

export interface ApiIntegration {
    id: string,
    name: string,
    baseUrl: string,
    specification: Record<string, unknown>,
    createdAt: string,
    updatedAt: string,
};

interface GetAPIsResponse {
    apis: ApiIntegration[];
}

interface GetAPIResponse {
    api: ApiIntegration;
}

interface CreateAPIResponse {
    api: ApiIntegration;
    endpoints: ApiEndpoint[];
}

export interface ApiEndpoint {
    method: string;
    path: string;
    summary: string;
    operationId?: string;
    parameters?: unknown[];
    requestBody?: unknown;
    responses?: unknown;
    security?: Record<string, string[]>[];
    securitySchemes?: Record<string, unknown>;
}

export async function getAPIs(): Promise<ApiIntegration[]> {
    const data = await request<GetAPIsResponse>("/integrations");
    return data.apis;
}

export async function getAPI(id: string): Promise<ApiIntegration> {
    const data = await request<GetAPIResponse>(`/integrations/${id}`);

    return data.api;
}

export async function saveAPI(name: string, specification: Record<string, unknown>): Promise<CreateAPIResponse> {
    return request<CreateAPIResponse>(`/integrations`, {
        method: "POST",
        body: JSON.stringify({
            name,
            specification,
        }),
    });
}

export async function deleteAPI(id: string): Promise<void> {
    return request<void>(`/integrations/${id}`, {
        method: "DELETE",
    });
}