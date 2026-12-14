import {defineConfig} from '@playwright/test';
export default defineConfig({testDir:'./tests',testMatch:'*.spec.js',timeout:240000,workers:1,reporter:[['list'],['json',{outputFile:'evidence/browser-results.json'}]],outputDir:'evidence/browser-artifacts',
  webServer:process.env.TEST_URL?undefined:{command:'npx vite --host 127.0.0.1 --port 4273 --strictPort',port:4273,reuseExistingServer:true},
  use:{baseURL:process.env.TEST_URL||'http://127.0.0.1:4273',headless:true,launchOptions:{executablePath:process.env.CHROMIUM_PATH||undefined},screenshot:'only-on-failure'},});
