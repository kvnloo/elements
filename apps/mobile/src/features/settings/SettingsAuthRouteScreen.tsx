import { cloudAuthController, useActivateCloudAuth } from "../cloud/cloudAuth";
import { hasCloudPublicConfig } from "../cloud/publicConfig";

// Without cloud config the app has no entry point here and appLinking drops the deep link.
export function SettingsAuthRouteScreen() {
  const { publishableKey } = cloudAuthController;
  return hasCloudPublicConfig() && publishableKey !== null ? (
    <ConfiguredSettingsAuthRouteScreen publishableKey={publishableKey} />
  ) : null;
}

function ConfiguredSettingsAuthRouteScreen(props: { readonly publishableKey: string }) {
  // Opening this screen is the explicit sign-in trigger that loads Clerk.
  useActivateCloudAuth();
  const { SettingsAuthClerkScreen } =
    require("./SettingsAuthClerkScreen") as typeof import("./SettingsAuthClerkScreen");
  return <SettingsAuthClerkScreen publishableKey={props.publishableKey} />;
}
