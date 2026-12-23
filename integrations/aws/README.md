# AWS provider integration plan

UXR should support AWS without becoming AWS-specific. Use separate adapters because AWS products expose different workload and media models.

## Amazon GameLift Streams — games and app builds

Potential execution adapter for game/application builds deployed into GameLift Streams. AWS publishes a JavaScript Web SDK and sample backend/web client; an application and active stream capacity group are prerequisites. The UXR adapter should:

1. Keep AWS credentials server-side using a dedicated least-privilege role.
2. Map a UXR resource manifest to an AWS application/build and stream-group configuration.
3. Allocate/start a stream only after UXR identity, rights and concurrency checks pass.
4. Return the official provider SDK/client configuration to the UXR web SDK.
5. Meter stream duration/capacity and release/stop the provider session on UXR teardown.
6. Report provider readiness and regions; never present a planned resource as available if stream capacity is absent.

Official documentation: [GameLift Streams Web SDK and backend](https://docs.aws.amazon.com/gameliftstreams/latest/developerguide/sdk.html), [setting up the web SDK](https://docs.aws.amazon.com/gameliftstreams/latest/developerguide/setting-up-web-sdk.html).

This service executes application builds prepared for the service. It is not an API to run any game from a customer's personal Steam, Epic, Xbox or PlayStation library.

## Amazon WorkSpaces Applications — desktop/business apps

Potential execution adapter for Windows desktop software and managed application images. Customers need to configure the image, fleet, stack and supported authentication flow. Embedded website sessions have provider-specific URL, domain, cookie and authentication requirements.

Official documentation: [embedding WorkSpaces Applications streaming sessions](https://docs.aws.amazon.com/ia_ip/appstream2/latest/developerguide/embed-streaming-sessions-prerequisites.html).

UXR should map the provider session into its common player surface while leaving app installation, Windows licensing, customer data, private networking and image lifecycle in the customer's AWS account or dedicated runtime account.

## Amazon Luna

Luna is a consumer cloud gaming ecosystem, not interchangeable with GameLift Streams or WorkSpaces Applications. UXR should not assume an embeddable SDK or right to relay Luna streams. A future integration requires a public/partner interface and written platform authorization. Otherwise it remains an external destination, not an execution adapter.

## Operational note

Cloud capacity can incur charges even when underutilized. Implement capacity schedules, auto-scaling, session teardown, idle policies and per-customer cost controls before enabling customer workloads.
