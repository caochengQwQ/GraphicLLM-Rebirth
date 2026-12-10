import { Resvg } from '@resvg/resvg-js';
import { mkdir, writeFile } from 'node:fs/promises';
const folder = 'ios/App/App/Assets.xcassets';
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024"><defs><linearGradient id="bg" x2="1" y2="1"><stop stop-color="#13665f"/><stop offset="1" stop-color="#1d9c89"/></linearGradient></defs><path fill="url(#bg)" d="M0 0h1024v1024H0z"/><path d="M300 350L680 300M300 350L510 680M680 300L510 680" fill="none" stroke="#a5e5d5" stroke-width="32" stroke-linecap="round"/><rect x="165" y="225" width="260" height="250" rx="48" fill="#fff"/><rect x="590" y="190" width="230" height="220" rx="44" fill="#e1f7ed"/><rect x="390" y="570" width="260" height="250" rx="48" fill="#fff"/><path d="M225 300h140M225 350h110M225 400h75M650 260h110M650 310h80M450 650h140M450 700h110M450 750h75" stroke="#218a7d" stroke-width="18" stroke-linecap="round"/></svg>`;
await mkdir(`${folder}/AppIcon.appiconset`, { recursive: true });
await writeFile(`${folder}/AppIcon.appiconset/AppIcon.png`, new Resvg(svg).render().asPng());
await writeFile(
  `${folder}/AppIcon.appiconset/Contents.json`,
  JSON.stringify(
    {
      images: [{ filename: 'AppIcon.png', idiom: 'universal', platform: 'ios', size: '1024x1024' }],
      info: { author: 'xcode', version: 1 },
    },
    null,
    2,
  ),
);
const splash = `<svg xmlns="http://www.w3.org/2000/svg" width="1366" height="1366"><rect width="1366" height="1366" fill="#f4f6f9"/><svg x="573" y="573" width="220" height="220" viewBox="0 0 1024 1024">${svg.replace(/^.*?<svg[^>]*>/, '').replace(/<\/svg>$/, '')}</svg></svg>`;
await mkdir(`${folder}/Splash.imageset`, { recursive: true });
await writeFile(`${folder}/Splash.imageset/splash.png`, new Resvg(splash).render().asPng());
await writeFile(
  `${folder}/Splash.imageset/Contents.json`,
  JSON.stringify(
    { images: [{ filename: 'splash.png', idiom: 'universal' }], info: { author: 'xcode', version: 1 } },
    null,
    2,
  ),
);
