import konfig from '@juliusicon/eslint';

export default konfig({ wurzel: import.meta.dirname, ignores: ['.venv/**', 'docs/**', 'vite.config.ts'] });
