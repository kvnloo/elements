import { createFileRoute } from "@tanstack/react-router";
import { WavelengthSettingsPanel } from "../components/social/WavelengthSettings";

export const Route = createFileRoute("/_chat/settings/wavelength")({
  component: WavelengthSettingsPanel,
});
