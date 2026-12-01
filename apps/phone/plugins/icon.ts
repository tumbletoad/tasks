// The app's icon on Android (icon-resources.ts), written into the project `expo prebuild` generates,
// under names of its own, and named as the app's icon in its manifest.
import { withAndroidManifest, withDangerousMod, XML, type ConfigPlugin } from "expo/config-plugins";
import { ICON_RESOURCE, iconResources } from "./icon-resources.ts";

const withGateIcon: ConfigPlugin = (config) => {
  config = withDangerousMod(config, [
    "android",
    async (c) => {
      const res = `${c.modRequest.platformProjectRoot}/app/src/main/res`;
      for (const [path, text] of Object.entries(iconResources())) {
        await XML.writeXMLAsync({ path: `${res}/${path}`, xml: await XML.parseXMLAsync(text) });
      }
      return c;
    },
  ]);
  return withAndroidManifest(config, (c) => {
    for (const application of c.modResults.manifest.application ?? []) {
      application.$["android:icon"] = `@mipmap/${ICON_RESOURCE}`;
      application.$["android:roundIcon"] = `@mipmap/${ICON_RESOURCE}`;
    }
    return c;
  });
};

export default withGateIcon;
