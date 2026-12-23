# Console adapter — integration and rights design

**Status:** No console protocol implementation in 0.1.0.

Potential supported paths, subject to platform approval:

1. User-owned console + official Remote Play client on a paired PC; capture only the client application and relay it into UXR.
2. User-owned physical console + compliant HDMI capture device and local capture host; no protected-content or DRM circumvention.
3. Licensed managed console installation operated under a manufacturer/publisher partnership.

The adapter contract should expose `consoleFamily`, `connectionMethod`, `controllerModes`, `captureDevice`, `supportedResolution`, `protectedContentStatus` and `rightsRecordId` as provider capability metadata.

UXR must not implement proprietary protocol circumvention, credential harvesting, HDCP/DRM bypass, anti-cheat bypass or unauthorized account pooling. Platform terms, user ownership, content licensing and broadcast permission are reviewed before a console resource becomes available.
