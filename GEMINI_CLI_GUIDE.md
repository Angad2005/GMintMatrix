# Use Gemini CLI with GMatrixMint

This guide uses Gemini CLI as a **local development assistant** while you work on the GMatrixMint repository. It does not configure the deployed web app to call Gemini CLI.

## Important distinction

The running app's optional Copilot and document extraction call the backend in `backend/`, which uses Google's `@google/genai` SDK with Vertex AI / Google Cloud credentials. Gemini CLI is an interactive terminal program, not the app's model server. Installing or authenticating the CLI will not change the app's Copilot or document-processing behavior.

Keep the access key for the CLI only. Do not add it to frontend variables, `.env.local`, source code, or any file committed to Git. In particular, never use a `VITE_` variable for a Gemini key.

## 1. Install Gemini CLI

GMatrixMint requires Node.js 22 or later; the official CLI currently requires Node.js 20 or later. From a terminal:

```bash
npm install -g @google/gemini-cli
gemini --version
```

The [official installation guide](https://geminicli.com/docs/get-started/installation/) lists other installation options.

## 2. Authenticate with your Gemini API key

This method applies to a Gemini API key from [Google AI Studio](https://aistudio.google.com/app/apikey). Do not paste the key into chat, a command that will be saved in shell history, a repository file, or a screenshot.

Set `GEMINI_API_KEY` in your local terminal session using your operating system's secure secret-entry method, then start the CLI in the repository. The CLI's official instructions require this environment variable for API-key authentication:

```bash
cd /path/to/GMintMatrix
gemini
```

When prompted for authentication, select **Use Gemini API key**. Do not type the actual key directly into the command line; use a secure local method to set the environment variable. If the CLI prompts for a Google Cloud project or Vertex AI instead, stop and check the key type and the [official authentication guide](https://geminicli.com/docs/get-started/authentication/); AI Studio API keys and Google Cloud credentials are not interchangeable.

Keep the environment variable limited to your local terminal session. Avoid putting the actual key in a shell command or project `.env` file, and unset the variable when finished.

## 3. Work in the project

Launch Gemini CLI from the repository root so you can ask it to inspect project files. For example:

```text
Explain how GMatrixMint handles Firebase sign-in and where its backend calls Gemini.
```

Review the CLI's proposed commands and file edits before approving them. Do not provide production ledger data, Firebase service-account credentials, or other private material in prompts.

## 4. Verify the app separately

The CLI is for development assistance only. The app's live Gemini features continue to depend on its configured backend. To run the app locally, follow the local development instructions in [README.md](./README.md), then run its tests:

```bash
npm run test:all
```

To configure Gemini for the app itself, the backend must be configured for its existing Vertex AI integration; a Gemini CLI API key alone does not enable that integration.

## Official references

- [Gemini CLI installation](https://geminicli.com/docs/get-started/installation/)
- [Gemini CLI authentication](https://geminicli.com/docs/get-started/authentication/)
- [Gemini CLI quickstart](https://geminicli.com/docs/get-started/)
