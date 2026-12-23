# Conference / live experience media adapter

**Status:** Capability profile and target architecture only; no SFU is shipped in 0.1.0.

## Recommended media topology

- WebRTC + SFU for speakers, audience interaction, breakout rooms, moderators and low-latency participant media.
- HLS or low-latency HLS + CDN for large primarily view-only audiences.
- A bridge or egress service to publish selected stage/room feeds to broadcast/CDN destinations.
- Separate data channels/websocket topics for chat, Q&A, reactions, polls and synchronized application controls.

## Roles

`owner`, `presenter`, `moderator`, `attendee`, `collaborator`, `spectator`.

Roles are enforced by the control plane and media adapter; hiding a UI control is not authorization.

## Required capabilities

- Room provisioning and scheduled events.
- Participant join authorization and waiting rooms.
- Speaker permissions, mute/kick/ban and abuse reporting.
- Breakout rooms and stage/audience separation.
- Recording consent and retention policy.
- Captions, accessibility and localization hooks.
- SFU scale tests and broadcast CDN egress accounting.
- Event health and operator dashboard.
