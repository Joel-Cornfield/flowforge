
import { useEffect, useState } from "react";
import {
    getAPIs,
    saveAPI,
    type ApiIntegration,
} from "../lib/integrationApi";
import IntegrationCard from "../components/integrations/IntegrationCard";
import { useNavigate } from "react-router";

function Integrations() {
    const [apis, setApis] = useState<ApiIntegration[]>([]);
    const [isLoading, setIsLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [submitError, setSubmitError] = useState<string | null>(null);
    const navigate = useNavigate();

    const [name, setName] = useState("");
    const [nameError, setNameError] = useState<string | null>(null);
    const [specification, setSpecification] = useState("");
    const [specificationError, setSpecificationError] = useState<string | null>(null);
    const [isSaving, setIsSaving] = useState(false);
    const [showForm, setShowForm] = useState(false);
    const [successMessage, setSuccessMessage] = useState<string | null>(null);

    useEffect(() => {
        const initialiseAPIs = async () => {
            setIsLoading(true);
            setError(null);

            try {
                const apis = await getAPIs();
                setApis(apis);
            } catch (error) {
                setError(
                    error instanceof Error
                        ? error.message
                        : "Failed to load APIs"
                );
            } finally {
                setIsLoading(false);
            }
        };

        void initialiseAPIs();
    }, []);

    const handleSaveAPI = async (event: React.SubmitEvent<HTMLFormElement>) => {
        event.preventDefault();
        setSubmitError(null);
        setIsSaving(true);
        setSuccessMessage(null);

        try {
            if (!name.trim()) {
                setNameError("Please enter an integration name.");
                setIsSaving(false);
                return;
            }

            setNameError(null);

            let parsedSpecification: Record<string, unknown>;

            try {
                parsedSpecification = JSON.parse(specification);

                if (typeof parsedSpecification !== "object" || parsedSpecification === null || Array.isArray(parsedSpecification)) {
                    throw new Error("Specification must be a JSON object.")
                } 
            } catch {
                setSpecificationError("Invalid JSON. Please check your OpenAPI specification.");
                setIsSaving(false);
                return;
            }

            setSpecificationError(null);

            await saveAPI(name.trim(), parsedSpecification);

            const updatedAPIs = await getAPIs();
            setApis(updatedAPIs);
            setSuccessMessage("Integration imported successfully!");

            setName("");
            setSpecification("");
            setShowForm(false);
        } catch (error) {
            setSubmitError(
                error instanceof Error
                    ? error.message
                    : "Failed to save integration."
            );
        } finally {
            setIsSaving(false);
        }
    };
    

    if (isLoading) {
        return <div>Loading integrations...</div>;
    }

    if (error) {
        return <div>Error: {error}</div>;
    }

    return (
        <div className="integrations-page">
            <div className="integrations-header">
                <div>
                    <h1>API Integrations</h1>
                    <p>Connect external APIs to your workflows.</p>
                </div>

                <button
                    className="primary-button"
                    onClick={() => {setSuccessMessage(null); setSubmitError(null); setShowForm((previous) => !previous);}}
                >
                    {showForm ? "Cancel" : "+ Add Integration"}
                </button>
            </div>

            {successMessage && (
                <div className="form-success">
                    {successMessage}
                </div>
            )}
            {showForm && (
                <form className="integration-form" onSubmit={handleSaveAPI}>
                    {submitError && (
                        <div className="form-error">
                            {submitError}
                        </div>
                    )}
                    <div className="integration-form-header">
                        <h2>Add New Integration</h2>
                        <p>
                            Import an API using its OpenAPI specification.
                        </p>
                    </div>

                    <div className="integration-form-field">
                        <label htmlFor="integration-name">
                            Integration Name
                        </label>

                        <input
                            id="integration-name"
                            value={name}
                            onChange={(event) => {
                                setName(event.target.value);
                                if (event.target.value.trim()) {
                                    setNameError(null);
                                }
                            }}
                            placeholder="e.g. Petstore API"
                            className={nameError ? "input-invalid" : ""}
                            required
                        />

                        {nameError && (
                            <span className="field-error">{nameError}</span>
                        )}
                    </div>

                    <div className="integration-form-field">
                        <label htmlFor="integration-specification">
                            OpenAPI Specification
                        </label>

                        <textarea
                            id="integration-specification"
                            value={specification}
                            onChange={(event) => {
                                setSpecification(event.target.value)
                                setSpecificationError(null);
                            }}
                            placeholder="Paste your OpenAPI JSON specification here..."
                            rows={12}
                            className={specificationError ? "input-invalid" : ""}
                            required
                        />

                        {specificationError && (
                            <span className="field-error">{specificationError}</span>
                        )}

                        <span className="form-hint">
                            Paste a valid OpenAPI JSON specification.
                        </span>
                    </div>

                    <div className="integration-form-actions">
                        <button
                            type="button"
                            className="secondary-button"
                            onClick={() => setShowForm(false)}
                        >
                            Cancel
                        </button>

                        <button
                            type="submit"
                            className="primary-button"
                            disabled={isSaving}
                        >
                            {isSaving ? "Importing..." : "Import API"}
                        </button>
                    </div>
                </form>
            )}

            {apis.length === 0 ? (
                <p>No integrations found.</p>
            ) : (
                <div className="integrations-grid">
                    {apis.map((api) => (
                        <IntegrationCard
                            key={api.id}
                            api={api}
                            onClick={() => {
                                navigate(`/integrations/${api.id}`);
                            }}
                        />
                    ))}
                </div>
            )}
        </div>
    );
}

export default Integrations;
