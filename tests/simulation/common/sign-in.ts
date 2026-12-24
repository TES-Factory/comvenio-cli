// Stores the sign-in of one invented person as `comvenio login` does after the browser: the same two functions, in the
// home folder of the simulation. The actions played here need a person; a machine grant never carries their scopes.
import { writeConnectorLogin } from "../../../src/auth.ts";
import { oauthRuntime } from "../../../src/oauth/client.ts";
import { saveOAuthCredentials } from "../../../src/oauth/credential-store.ts";

const { SIM_TOKEN = "", SIM_REFRESH = "", SIM_SCOPES = "", SIM_CLUB } = process.env;
const { gatewayBaseUrl, clientId, resource, scopes } = oauthRuntime("https://apidev.comvenio.app", undefined, SIM_SCOPES.split(" ") as Parameters<typeof oauthRuntime>[2]);
saveOAuthCredentials({ accessToken: SIM_TOKEN, refreshToken: SIM_REFRESH, accessExpiresAt: Date.now() + 12 * 3_600_000 });
writeConnectorLogin({ gatewayBaseUrl, environment: "dev", clubId: SIM_CLUB, connector: { clientId, resource, scopes } });
