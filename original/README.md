# GlobalChat original UI baseline
This public UI-only snapshot is authorized for design experimentation. The original private repository is unchanged. Includes uni-app Vue/SCSS/TypeScript, client service adapters, demo assets, dependency lockfile, shared design tokens and existing UI census tests. The server source, private deployment documentation and configuration, real accounts and backend integration test scripts are excluded. Do not set VITE_GLOBALCHAT_API_ORIGIN in public CI. Use demo fixtures only.
Build: cd original/apps/globalchat_uniapp && npm ci && npm run typecheck && CI=1 npm run build:h5.
Run the existing 73-state census after installing Playwright 1.58.2 and Chromium. This baseline is H5, not proof of native Android/iOS or live API behavior.
