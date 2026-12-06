import { oauthEndpoints, type HttpsUrl, type OAuthEnvironment } from "@comvenio/auth";

export interface RailwayDeploymentConfig {
  environment: OAuthEnvironment;
  domain: string;
  endpoint: `${HttpsUrl}/mcp`;
  audience: HttpsUrl;
  health_path: "/health";
  /** Railway's deployment healthcheck (railway.json healthcheckPath). */
  deploy_readiness_path: "/health/ready";
  readiness_path: "/ready";
  secret_namespace: "MCP_DEV" | "MCP_PROD";
  required_secret_names: readonly string[];
  /**
   * Groups that are all-or-nothing: the feature is on only when every name is
   * set (K15 uploads and jobs also need the shared-state Redis and key).
   */
  optional_secret_groups: Readonly<Record<"jobs_files", readonly string[]>>;
  rollback: {
    strategy: "railway_previous_successful_deployment";
    readiness_gate_required: true;
    drain_timeout_seconds: 20;
  };
}

function deployment(environment: OAuthEnvironment): RailwayDeploymentConfig {
  const audience = oauthEndpoints(environment).resource;
  const prefix = environment === "production" ? "MCP_PROD" : "MCP_DEV";
  const edgeSecretNames = environment === "production"
    ? ["MCP_EDGE_SHARED_SECRET"]
    : [];
  return {
    environment,
    domain: new URL(audience).hostname,
    endpoint: `${audience}/mcp`,
    audience,
    health_path: "/health",
    deploy_readiness_path: "/health/ready",
    readiness_path: "/ready",
    secret_namespace: prefix,
    required_secret_names: [
      "MCP_PUBLIC_ORIGIN",
      ...edgeSecretNames,
      "COMVENIO_API_BASE_URL",
      "AUTH_SERVICE_BASE_URL",
      "INTERNAL_API_KEY",
      "MCP_RELEASE_SCOPE",
      "MCP_SHARED_STATE_ENCRYPTION_KEY",
      "MCP_SHARED_STATE_REDIS_URL",
      `${prefix}_ALLOWED_ORIGINS`,
      `${prefix}_ALLOWED_HOSTS`,
    ],
    optional_secret_groups: {
      jobs_files: [
        "JOB_BINDING_SECRET",
        "MCP_CLAMD_HOST",
        "MCP_CLAMD_PORT",
        "MCP_UPLOAD_S3_ACCESS_KEY_ID",
        "MCP_UPLOAD_S3_BUCKET",
        "MCP_UPLOAD_S3_ENDPOINT",
        "MCP_UPLOAD_S3_REGION",
        "MCP_UPLOAD_S3_SECRET_ACCESS_KEY",
      ],
    },
    rollback: {
      strategy: "railway_previous_successful_deployment",
      readiness_gate_required: true,
      drain_timeout_seconds: 20,
    },
  };
}

const DEPLOYMENTS: Record<OAuthEnvironment, RailwayDeploymentConfig> = {
  development: {
    ...deployment("development"),
  },
  production: {
    ...deployment("production"),
  },
};

export function railwayDeploymentConfig(environment: OAuthEnvironment): RailwayDeploymentConfig {
  return structuredClone(DEPLOYMENTS[environment]);
}

export function validateRailwayDeploymentConfig(config: RailwayDeploymentConfig): void {
  const expected = DEPLOYMENTS[config.environment];
  if (JSON.stringify(config) !== JSON.stringify(expected)
    || !config.required_secret_names.includes("MCP_PUBLIC_ORIGIN")
    || !config.required_secret_names.includes("MCP_RELEASE_SCOPE")
    || !config.required_secret_names.includes("MCP_SHARED_STATE_ENCRYPTION_KEY")
    || !config.required_secret_names.includes("MCP_SHARED_STATE_REDIS_URL")
    || (config.environment === "production"
      && !config.required_secret_names.includes("MCP_EDGE_SHARED_SECRET"))) {
    throw new Error("Die Railway-Deployment-Konfiguration ist ungültig.");
  }
}
