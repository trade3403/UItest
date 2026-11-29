const { chromium } = require('playwright');
const fs = require('node:fs');
const path = require('node:path');

async function capture() {
  const browser = await chromium.launch({executablePath:'/usr/bin/chromium',args:['--no-sandbox']});
  const results = [];
  try {
    for (const width of [320,375,390,414,768]) {
      const page = await browser.newPage({viewport:{width,height:844},deviceScaleFactor:width === 390 ? 3 : 1});
      await page.route('https://globalchat.test/**', async route => {
        const filename = new URL(route.request().url()).pathname.slice(1);
        await route.fulfill({path:path.join(__dirname,filename)});
      });
      const folder = path.join(__dirname, width === 390 ? 'hd' : `checks/${width}`);
      fs.mkdirSync(folder,{recursive:true});
      for (let screen=1;screen<=8;screen++) {
        await page.goto('https://globalchat.test/index.html?screen='+screen);
        await page.evaluate(() => document.fonts.ready);
        const measurements = await page.evaluate(() => {
          const root = document.querySelector('.screen');
          const bounds = root.getBoundingClientRect();
          const controls = [...root.querySelectorAll('button,a,input,textarea')].filter(node => node.tagName !== 'INPUT');
          return {
            width:bounds.width,
            height:bounds.height,
            overflow:document.documentElement.scrollWidth > innerWidth || root.scrollWidth > root.clientWidth,
            missingImages:[...root.querySelectorAll('img')].filter(img => !img.complete || !img.naturalWidth).length,
            smallestTarget:Math.min(...controls.map(node=>node.getBoundingClientRect().height)),
          };
        });
        await page.locator('.screen').screenshot({path:path.join(folder,`${screen}.png`)});
        results.push({viewportWidth:width,screen,...measurements});
      }
      await page.close();
    }
  } finally {
    await browser.close();
  }
  fs.writeFileSync(path.join(__dirname,'layout-check.json'), JSON.stringify(results,null,2)+'\n');
  if (results.some(row => row.overflow || row.missingImages || row.smallestTarget < 44 || row.height !== 844)) process.exitCode=1;
}
capture().catch(error=>{console.error(error);process.exitCode=1});
