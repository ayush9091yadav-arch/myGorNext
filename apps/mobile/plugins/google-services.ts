import {
  AndroidConfig,
  withAppBuildGradle,
  withDangerousMod,
  withProjectBuildGradle,
  type ExportedConfig,
} from 'expo/config-plugins';

/**
 * Security review L1: the Android build's google-services.json, wired in at `expo prebuild` only.
 *
 * Expo's own wiring reads `android.googleServicesFile` from the static config; that value is
 * also embedded in the built app (assets/app.config) and would name the build PC's absolute path
 * to anyone who unzips it. Here the path lives only in a closure and is shown to Expo's helpers
 * inside the prebuild mods (which never run when the app config is read for embedding), so the
 * shipped config carries no such path. Does the same three jobs as Expo's: copy the file to
 * android/app, add the Google services classpath, apply the Gradle plugin.
 */
export function withGoogleServicesFile<C extends ExportedConfig>(config: C, path: string): C {
  const seen = (c: ExportedConfig): ExportedConfig => ({
    ...c,
    android: { ...c.android, googleServicesFile: path },
  });
  let out = withProjectBuildGradle(config, (c) => {
    c.modResults.contents = AndroidConfig.GoogleServices.setClassPath(
      seen(c),
      c.modResults.contents,
    );
    return c;
  });
  out = withAppBuildGradle(out, (c) => {
    c.modResults.contents = AndroidConfig.GoogleServices.applyPlugin(
      seen(c),
      c.modResults.contents,
    );
    return c;
  });
  return withDangerousMod(out, [
    'android',
    async (c) => {
      await AndroidConfig.GoogleServices.setGoogleServicesFile(seen(c), c.modRequest.projectRoot);
      return c;
    },
  ]) as C;
}

export default withGoogleServicesFile;
