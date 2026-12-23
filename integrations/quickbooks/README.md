# QuickBooks integration patterns

UXR should treat QuickBooks Online and QuickBooks Desktop as different delivery models.

## QuickBooks Online: native integration first

- Register an app with Intuit.
- Implement Intuit OAuth 2.0 authorization-code flow and CSRF `state` validation.
- Request the minimum required scopes.
- Store access/refresh tokens encrypted server-side, indexed by the authorized company (`realmId`) and UXR organization.
- Refresh tokens using Intuit's documented flow; support reauthorization/revocation.
- Apply customer-level RBAC and log every operation.
- Do not place accounting tokens in the browser or the resource manifest.

Official documentation: [Intuit OAuth 2.0 setup](https://developer.intuit.com/app/developer/qbo/docs/develop/authentication-and-authorization/oauth-2.0). Intuit requires app registration and user authorization before accessing a QuickBooks Online company.

This is an API-native integration, not a remote screen stream. It is generally preferable for reports, dashboards, workflow automation and synchronization.

## QuickBooks Desktop: remote application delivery

Potentially launch inside a dedicated Windows runtime where the customer installs and licenses its own software. Stream the application UI through an approved cloud application/desktop provider. Keep each customer's company data isolated. Use named users and licensing that permits the deployment model. Clipboard, file transfer, printing, exports and recording are disabled by default until customer policy and vendor terms are reviewed.

## Important distinction

UXR does not bundle QuickBooks, resell its licenses, store raw accounting credentials or make an ordinary user's desktop license valid for a multi-tenant hosted farm. The customer/vendor licensing and technical environment must support the chosen mode.
