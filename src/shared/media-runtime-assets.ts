export const mediaEngines = ['mediabunny', 'ffmpeg'] as const
export type MediaEngine = (typeof mediaEngines)[number]
export const mediaAssets = {
  mediabunny: {
    script: {
      url: 'https://cdn.jsdelivr.net/npm/mediabunny@1.59.1/dist/bundles/mediabunny.cjs',
      bytes: 1564621,
      sha256: 'dacc7c365f7b11e4d32a525519eed4c05a8668a55b60331f45c7bce07e3eed59',
    },
  },
  ffmpeg: {
    script: {
      url: 'https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.10/dist/umd/ffmpeg-core.js',
      bytes: 112059,
      sha256: 'b266ab5b952555881dd6310663986994a182acb2b7ff25cf10a25f7a37ac2b21',
    },
    wasm: {
      url: 'https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.10/dist/umd/ffmpeg-core.wasm',
      bytes: 32232419,
      sha256: '9f57947a5bd530d8f00c5b3f2cb2a3492faa7e5d823315342d6a8656d0a6b7b7',
    },
  },
} as const
