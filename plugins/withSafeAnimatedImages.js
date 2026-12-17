const fs = require('fs');
const path = require('path');
const { withDangerousMod } = require('expo/config-plugins');

const INIT_MARKER = 'sdImageView.maxBufferSize = 16 * 1024 * 1024';
const INIT_ANCHOR = 'sdImageView.layer.minificationFilter = .trilinear';
const INIT_PATCH = `${INIT_ANCHOR}

    // [withSafeAnimatedImages] Cap animated GIF/WebP frame buffer to 16MB & release on stop
    sdImageView.maxBufferSize = 16 * 1024 * 1024
    sdImageView.shouldIncrementalLoad = true
    sdImageView.clearBufferWhenStopped = true
    sdImageView.runLoopMode = .default`;

const SCALE_MARKER = 'let animatedScale = min(screenScale, 1.5)';
const SCALE_ANCHOR =
  'sdImageView.animationTransformer = SDImageResizingTransformer(size: size * screenScale, scaleMode: .fill)';
const SCALE_PATCH = `// [withSafeAnimatedImages] Cap animated frame resize scale to 1.5x (cuts 3x Retina RAM by 75%)
        let animatedScale = min(screenScale, 1.5)
        sdImageView.animationTransformer = SDImageResizingTransformer(size: size * animatedScale, scaleMode: .fill)`;

/**
 * Pure, idempotent patcher for expo-image's iOS ImageView.swift.
 * Returns { content, changed, warnings }.
 */
function patchImageViewSwift(source) {
  let content = source;
  let changed = false;
  const warnings = [];

  if (!content.includes(INIT_MARKER)) {
    if (content.includes(INIT_ANCHOR)) {
      content = content.replace(INIT_ANCHOR, INIT_PATCH);
      changed = true;
    } else {
      warnings.push(
        `Could not find init anchor ("${INIT_ANCHOR}") in expo-image ImageView.swift; skipping buffer cap patch.`
      );
    }
  }

  if (!content.includes(SCALE_MARKER)) {
    if (content.includes(SCALE_ANCHOR)) {
      content = content.replace(SCALE_ANCHOR, SCALE_PATCH);
      changed = true;
    } else {
      warnings.push(
        `Could not find processImage anchor ("${SCALE_ANCHOR}") in expo-image ImageView.swift; skipping animated scale cap patch.`
      );
    }
  }

  return { content, changed, warnings };
}

function resolveExpoImageViewSwiftPath(projectRoot) {
  const directPath = path.join(
    projectRoot,
    'node_modules',
    'expo-image',
    'ios',
    'ImageView.swift'
  );
  if (fs.existsSync(directPath)) {
    return directPath;
  }
  try {
    return require.resolve('expo-image/ios/ImageView.swift', {
      paths: [projectRoot],
    });
  } catch {
    return null;
  }
}

/**
 * Expo Config Plugin: patches expo-image's iOS ImageView.swift during
 * `expo prebuild --platform ios` so SDAnimatedImageView uses a bounded 16 MB
 * frame buffer, clears buffers when stopped, runs on .default runLoopMode so
 * scrolling stays locked at 60/120fps without fighting texture uploads, and
 * caps animated frame downscaling to 1.5x (instead of 3x Retina).
 */
function withSafeAnimatedImages(config) {
  return withDangerousMod(config, [
    'ios',
    async (modConfig) => {
      try {
        const projectRoot = modConfig.modRequest.projectRoot;
        const targetPath = resolveExpoImageViewSwiftPath(projectRoot);
        if (!targetPath) {
          console.warn(
            '[withSafeAnimatedImages] expo-image/ios/ImageView.swift not found; skipping native patch.'
          );
          return modConfig;
        }

        const original = fs.readFileSync(targetPath, 'utf8');
        const { content, changed, warnings } = patchImageViewSwift(original);

        for (const warning of warnings) {
          console.warn(`[withSafeAnimatedImages] ${warning}`);
        }

        if (changed) {
          fs.writeFileSync(targetPath, content, 'utf8');
          console.log(
            '[withSafeAnimatedImages] Patched expo-image/ios/ImageView.swift with 16MB buffer cap, .default runLoopMode & 1.5x animated scale cap.'
          );
        }
      } catch (err) {
        console.warn(
          '[withSafeAnimatedImages] Failed to patch expo-image ImageView.swift (continuing prebuild):',
          err && err.message ? err.message : err
        );
      }
      return modConfig;
    },
  ]);
}

withSafeAnimatedImages.patchImageViewSwift = patchImageViewSwift;

module.exports = withSafeAnimatedImages;
