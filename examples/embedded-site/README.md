# Third-party website integration

This example demonstrates the target shape of an integration. It assumes the customer has a server-side token exchange that supplies a short-lived UXR API token to an authenticated user. Do not put provider credentials or an organization-wide secret in browser code.

```html
<div id="experience-stage" tabindex="0">
  <video id="experience-video" autoplay playsinline></video>
</div>
<button id="launch">Launch experience</button>
```

```ts
import { ExperienceClient } from "@uxr/web-sdk";

const client = new ExperienceClient({
  apiOrigin: "https://uxr-api.example.com",
  accessToken: window.currentUserUxrToken,
  organizationId: window.currentOrganizationId
});

const video = document.querySelector("#experience-video") as HTMLVideoElement;
const stage = document.querySelector("#experience-stage") as HTMLElement;
let currentSession;
let currentPlayer;

document.querySelector("#launch")?.addEventListener("click", async () => {
  // Reserve during the user gesture; many browsers block popups opened after an await.
  const hostWindow = client.reserveExecutionWindow();
  currentSession = await client.createSession("approved-resource-id");
  // For browser-peer demo providers only. Provider-managed adapters launch through their own broker.
  client.navigateExecutionWindow(currentSession, hostWindow);
  currentPlayer = client.mountPlayer(currentSession, {
    video,
    keyboardTarget: stage,
    onState: (state, details) => console.log("UXR session", state, details)
  });
  await currentPlayer.connect();
});
```

The browser SDK is a presentation/input component, not the authorization boundary. Every resource launch, session read, stop request and media ticket is validated by the UXR control plane.
