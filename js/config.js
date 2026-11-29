// Site configuration the owner fills in. Leaving a value empty keeps that feature in its "not set up yet" state.
export const CONFIG = {
  // Google OAuth client ID (Web application) from the owner's Google Cloud console.
  // Enables "Sign in with Google" + sending Studio sources to the user's own Google Drive for NotebookLM.
  // Authorised JavaScript origin to add in Google Cloud: https://inzy0.github.io
  googleClientId: '975871805717-r37i17e7vam8u9rjipotvh436v140o77.apps.googleusercontent.com',
  notebookLmUrl: 'https://notebooklm.google.com/',
  driveFolderName: 'Evidara → NotebookLM',
  // URL of the deployed Evidara AI Worker (see worker/README.md), e.g. https://evidara-ai.<you>.workers.dev
  aiWorkerUrl: '',
  // URL of the deployed Evidara API (worker/), e.g. https://evidara-api.<you>.workers.dev. Turns on accounts,
  // verification, publishing, discussion, likes, follows, library sync, shared videos and AI images for everyone.
  apiUrl: 'https://evidara-api.evidara-health.workers.dev',
  // Local testing only: show the test sign-in form (works only if the server has DEV_LOGIN on).
  devLogin: false,
  // Optional: a free OpenAlex API key (https://openalex.org/settings/api) for the India institutions map and
  // other OpenAlex calls. Without it those calls share one small free budget per network and can pause briefly.
  // Leave empty to stay keyless. It is never created for you, because that would need your email address.
  openAlexKey: '',
};
