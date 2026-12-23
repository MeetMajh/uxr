# Provider and platform documentation notes

These are external integration references, not claims that those providers are already connected.

- Amazon GameLift Streams provides a JavaScript Web SDK and sample backend/web client for a developer's own prepared application builds: https://docs.aws.amazon.com/gameliftstreams/latest/developerguide/sdk.html
- Amazon GameLift Streams setup requires an AWS account, provider resources and active stream capacity; its Web SDK is integrated into the developer's web client: https://docs.aws.amazon.com/gameliftstreams/latest/developerguide/setting-up-web-sdk.html
- Amazon WorkSpaces Applications embedded streaming has its own image/fleet/stack, authentication URL and domain/cookie requirements: https://docs.aws.amazon.com/ia_ip/appstream2/latest/developerguide/embed-streaming-sessions-prerequisites.html
- QuickBooks Online integration uses Intuit OAuth 2.0 and user consent; the authorized company is identified by `realmId`: https://developer.intuit.com/app/developer/qbo/docs/develop/authentication-and-authorization/oauth-2.0
- Apple's App Review Guidelines contain distinct provisions for remote desktop clients and streaming games/software; iOS app distribution therefore requires a separate review from browser access: https://developer.apple.com/app-store/review/guidelines/

Provider APIs and policies can change. Re-check these sources and contractual terms when implementing each adapter and before public release.
