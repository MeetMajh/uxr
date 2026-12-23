import type {
  CreateSessionRequest, CreateSessionResponse, ExperienceSession,
  ResourceManifest, InputEnvelope
} from "@uxr/contracts";

export interface ExperienceClientOptions {
  apiOrigin: string;
  accessToken: string;
  organizationId: string;
  fetchImplementation?: typeof fetch;
}

export interface PlayerOptions {
  video: HTMLVideoElement;
  onState?: (state: string, detail?: string) => void;
  keyboardTarget?: HTMLElement;
  enableGamepad?: boolean;
  /** Desktop mode sends bounded keyboard/pointer input intended for a selected remote application window. */
  inputMode?: "game" | "desktop";
}

export interface ResourcesResponse { resources: ResourceManifest[]; organizationId: string }

export class ExperienceClient {
  private readonly apiOrigin: string;
  private readonly fetcher: typeof fetch;
  constructor(private readonly options: ExperienceClientOptions) {
    this.apiOrigin = options.apiOrigin.replace(/\/$/, "");
    this.fetcher = options.fetchImplementation ?? fetch.bind(globalThis);
  }

  private headers(): HeadersInit {
    return {
      "Content-Type": "application/json",
      Authorization: `Bearer ${this.options.accessToken}`,
      "x-organization-id": this.options.organizationId
    };
  }

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const response = await this.fetcher(`${this.apiOrigin}${path}`, { ...init, headers: { ...this.headers(), ...(init.headers ?? {}) } });
    const payload = await response.json().catch(() => ({})) as { error?: string };
    if (!response.ok) throw new Error(payload.error ?? `UXR request failed (${response.status})`);
    return payload as T;
  }

  async listResources(): Promise<ResourcesResponse> {
    return this.request<ResourcesResponse>("/v1/resources");
  }

  async createSession(resourceId: string, metadata: Record<string, unknown> = {}, deviceId?: string, applicationId?: string): Promise<CreateSessionResponse> {
    const body: CreateSessionRequest = { resourceId, metadata, ...(deviceId ? { deviceId } : {}), ...(applicationId ? { applicationId } : {}) };
    return this.request<CreateSessionResponse>("/v1/sessions", { method: "POST", body: JSON.stringify(body) });
  }

  async getSession(sessionId: string): Promise<{ session: ExperienceSession; live: boolean }> {
    return this.request(`/v1/sessions/${encodeURIComponent(sessionId)}`);
  }

  async stopSession(sessionId: string): Promise<void> {
    await this.request(`/v1/sessions/${encodeURIComponent(sessionId)}/stop`, { method: "POST" });
  }

  /** Reserve a blank host window synchronously inside the user's click/tap handler. */
  reserveExecutionWindow(target = "_blank"): Window | null {
    return window.open("about:blank", target);
  }

  /** Navigate a previously reserved window after createSession returns. */
  navigateExecutionWindow(session: CreateSessionResponse, reservedWindow: Window | null): void {
    if (!session.hostLaunchUrl) { reservedWindow?.close(); return; }
    if (reservedWindow && !reservedWindow.closed) reservedWindow.location.replace(session.hostLaunchUrl);
  }

  /** Convenience only; browsers may block this if called after an asynchronous API request. */
  openExecutionHost(session: CreateSessionResponse, target = "_blank"): Window | null {
    if (!session.hostLaunchUrl) throw new Error("This execution provider does not launch a browser host from the client");
    return window.open(session.hostLaunchUrl, target, "noopener,noreferrer");
  }

  mountPlayer(session: CreateSessionResponse, options: PlayerOptions): ExperiencePlayer {
    const refreshPlayerTicket = async (): Promise<string> => {
      const result = await this.request<{ playerTicket: string }>(`/v1/sessions/${encodeURIComponent(session.session.id)}/player-ticket`, { method: "POST", body: "{}" });
      return result.playerTicket;
    };
    return new ExperiencePlayer(this.apiOrigin, session, options, this.fetcher, refreshPlayerTicket);
  }
}

export class ExperiencePlayer {
  private peer?: RTCPeerConnection;
  private signaling?: WebSocket;
  private inputChannel?: RTCDataChannel;
  private inputListenersAttached = false;
  private signalingReconnectTimer?: ReturnType<typeof setTimeout>;
  private signalingReconnectAttempts = 0;
  private explicitlyClosed = false;
  private playerTicket: string;
  private remoteDescriptionSet = false;
  private pendingIce: RTCIceCandidateInit[] = [];
  private hostInterrupted = false;
  private gamepadFrame = 0;
  private gamepadWasConnected = false;
  private pressedKeys = new Set<string>();
  private lastPointerPoint: { x: number; y: number } | null = null;
  private pointerButtons = 0;
  private readonly keyDown: (event: KeyboardEvent) => void;
  private readonly keyUp: (event: KeyboardEvent) => void;
  private readonly pointerDown: (event: PointerEvent) => void;
  private readonly pointerMove: (event: PointerEvent) => void;
  private readonly pointerUp: (event: PointerEvent) => void;
  private readonly pointerCancel: (event: PointerEvent) => void;
  private readonly wheel: (event: WheelEvent) => void;

  constructor(
    private readonly apiOrigin: string,
    private readonly session: CreateSessionResponse,
    private readonly options: PlayerOptions,
    private readonly fetcher: typeof fetch = fetch.bind(globalThis),
    private readonly refreshPlayerTicket: () => Promise<string> = async () => session.playerTicket
  ) {
    this.playerTicket = session.playerTicket;
    this.keyDown = (event) => {
      if (event.repeat || event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return;
      if (this.options.inputMode === "desktop") {
        if (event.metaKey || event.altKey || event.code === "F4" || event.code === "Escape") return;
        event.preventDefault();
        this.pressedKeys.add(event.code);
        this.send({ version: 1, type: "desktop_key", code: event.code, pressed: true, shift: event.shiftKey, ctrl: event.ctrlKey, sentAt: Date.now() });
        return;
      }
      const allowed = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "w", "a", "s", "d", " "];
      if (!allowed.includes(event.key)) return;
      event.preventDefault();
      this.pressedKeys.add(this.normalizeKey(event.key));
      this.send({ version: 1, type: "key_state", keys: [...this.pressedKeys], sentAt: Date.now() });
    };
    this.keyUp = (event) => {
      if (this.options.inputMode === "desktop") {
        if (this.pressedKeys.delete(event.code)) this.send({ version: 1, type: "desktop_key", code: event.code, pressed: false, shift: event.shiftKey, ctrl: event.ctrlKey, sentAt: Date.now() });
        return;
      }
      const key = this.normalizeKey(event.key);
      if (this.pressedKeys.delete(key)) this.send({ version: 1, type: "key_state", keys: [...this.pressedKeys], sentAt: Date.now() });
    };
    this.pointerDown = (event) => {
      if (this.options.inputMode === "desktop") {
        try { this.options.video.setPointerCapture(event.pointerId); } catch { /* Pointer capture is best-effort. */ }
      }
      this.sendPointer(event);
    };
    this.pointerMove = (event) => { if (event.buttons || this.options.inputMode === "desktop") this.sendPointer(event); };
    this.pointerUp = (event) => {
      this.sendPointer(event);
      try { if (this.options.video.hasPointerCapture(event.pointerId)) this.options.video.releasePointerCapture(event.pointerId); } catch { /* Ignore stale pointer capture. */ }
    };
    this.pointerCancel = () => this.releasePointer();
    this.wheel = (event) => {
      if (this.options.inputMode !== "desktop") return;
      event.preventDefault();
      const point = this.normalizedPoint(event.clientX, event.clientY);
      if (!point) return;
      this.send({ version: 1, type: "wheel", ...point, deltaX: Math.max(-1200, Math.min(1200, event.deltaX)), deltaY: Math.max(-1200, Math.min(1200, event.deltaY)), sentAt: Date.now() });
    };
  }

  private normalizeKey(key: string): string { return key.toLowerCase().startsWith("arrow") ? key : key.toLowerCase(); }
  private normalizedPoint(clientX: number, clientY: number): { x: number; y: number } | null {
    const rect = this.options.video.getBoundingClientRect();
    const sourceWidth = this.options.video.videoWidth;
    const sourceHeight = this.options.video.videoHeight;
    if (rect.width <= 0 || rect.height <= 0 || sourceWidth <= 0 || sourceHeight <= 0) return null;
    // The player uses object-fit: contain. Remove the letterbox offsets so
    // normalized pointer coordinates map to the captured application's pixels.
    const scale = Math.min(rect.width / sourceWidth, rect.height / sourceHeight);
    const displayWidth = sourceWidth * scale;
    const displayHeight = sourceHeight * scale;
    const offsetX = (rect.width - displayWidth) / 2;
    const offsetY = (rect.height - displayHeight) / 2;
    const localX = clientX - rect.left - offsetX;
    const localY = clientY - rect.top - offsetY;
    if (localX < 0 || localY < 0 || localX > displayWidth || localY > displayHeight) return null;
    return { x: Math.max(0, Math.min(1, localX / displayWidth)), y: Math.max(0, Math.min(1, localY / displayHeight)) };
  }
  private sendPointer(event: PointerEvent): void {
    if (this.options.inputMode !== "desktop") return;
    event.preventDefault();
    const point = this.normalizedPoint(event.clientX, event.clientY);
    if (point) this.lastPointerPoint = point;
    const buttons = event.buttons;
    const target = point ?? (buttons === 0 ? this.lastPointerPoint : null);
    if (!target) return;
    this.pointerButtons = buttons;
    this.send({ version: 1, type: "pointer", ...target, buttons, sentAt: Date.now() });
  }
  private releasePointer(): void {
    if (this.options.inputMode !== "desktop" || this.pointerButtons === 0 || !this.lastPointerPoint) return;
    this.pointerButtons = 0;
    this.send({ version: 1, type: "pointer", ...this.lastPointerPoint, buttons: 0, sentAt: Date.now() });
  }
  private status(state: string, detail?: string): void { this.options.onState?.(state, detail); }

  async connect(): Promise<void> {
    this.status("connecting", "Opening secure signaling");
    const configUrl = new URL("/v1/stream-config", this.apiOrigin);
    configUrl.searchParams.set("ticket", this.session.playerTicket);
    const configResponse = await this.fetcher(configUrl);
    if (!configResponse.ok) throw new Error("Could not obtain stream network configuration");
    const network = await configResponse.json() as { iceServers: RTCIceServer[] };
    this.peer = new RTCPeerConnection({ iceServers: network.iceServers });
    // The offer must declare receive-capable media sections before the host can
    // answer with its captured application tracks. A data-channel-only offer
    // would negotiate signaling but no playable video stream.
    this.peer.addTransceiver("video", { direction: "recvonly" });
    this.peer.addTransceiver("audio", { direction: "recvonly" });
    this.peer.onicecandidate = (event) => {
      if (event.candidate && this.signaling?.readyState === WebSocket.OPEN) this.signaling.send(JSON.stringify({ type: "ice", candidate: event.candidate.toJSON() }));
    };
    this.peer.ontrack = async (event) => {
      this.options.video.srcObject = event.streams[0] ?? new MediaStream([event.track]);
      try { await this.options.video.play(); } catch { this.status("connected", "Tap the player to enable media playback"); }
      this.status("connected", "Interactive media is connected");
    };
    this.peer.onconnectionstatechange = () => {
      const state = this.peer?.connectionState ?? "closed";
      if (state === "connected") this.status("connected", "WebRTC media path established");
      else if (["failed", "disconnected"].includes(state)) this.status("interrupted", `WebRTC ${state}`);
    };
    this.explicitlyClosed = false;
    this.attachInputChannel(this.peer.createDataChannel("uxr-input", { ordered: true }));
    await this.openSignaling();
  }

  private attachInputChannel(channel: RTCDataChannel): void {
    this.inputChannel = channel;
    channel.onopen = () => {
      this.status("interactive", "Input channel ready");
      if (!this.inputListenersAttached) {
        const target = this.options.keyboardTarget ?? this.options.video.parentElement ?? document.body;
        target.tabIndex = target.tabIndex < 0 ? 0 : target.tabIndex;
        target.addEventListener("keydown", this.keyDown);
        target.addEventListener("keyup", this.keyUp);
        window.addEventListener("blur", this.releaseKeys);
        if (this.options.inputMode === "desktop") {
          this.options.video.addEventListener("pointerdown", this.pointerDown);
          this.options.video.addEventListener("pointermove", this.pointerMove);
          this.options.video.addEventListener("pointerup", this.pointerUp);
          this.options.video.addEventListener("pointercancel", this.pointerCancel);
          this.options.video.addEventListener("lostpointercapture", this.pointerCancel);
          this.options.video.addEventListener("wheel", this.wheel, { passive: false });
        }
        this.inputListenersAttached = true;
      }
      if (this.options.enableGamepad !== false) this.startGamepadPolling();
    };
    channel.onclose = () => {
      if (this.inputChannel === channel) this.inputChannel = undefined;
      this.status("interrupted", "Input channel closed; waiting for session recovery");
    };
  }

  private async openSignaling(): Promise<void> {
    if (this.explicitlyClosed) return;
    try {
      // Refresh on every signaling connection so a long-running session can recover
      // even after the initial short-lived player ticket has expired.
      this.playerTicket = await this.refreshPlayerTicket();
    } catch (error) {
      if (this.explicitlyClosed) return;
      this.status("interrupted", error instanceof Error ? `Could not refresh session access: ${error.message}` : "Could not refresh session access");
      this.scheduleSignalingReconnect();
      return;
    }
    if (this.explicitlyClosed) return;
    const signalingUrl = new URL(this.session.signalingPath, this.apiOrigin);
    signalingUrl.protocol = signalingUrl.protocol === "https:" ? "wss:" : "ws:";
    signalingUrl.searchParams.set("ticket", this.playerTicket);
    const socket = new WebSocket(signalingUrl);
    this.signaling = socket;
    socket.onopen = () => {
      if (this.signaling !== socket) return;
      this.signalingReconnectAttempts = 0;
      this.status("signaling", "Waiting for execution host");
    };
    socket.onmessage = (event) => void this.handleSignal(JSON.parse(String(event.data)) as Record<string, unknown>);
    socket.onerror = () => this.status("interrupted", "Signaling connection interrupted; reconnecting");
    socket.onclose = (event) => {
      if (this.signaling !== socket || this.explicitlyClosed) return;
      this.hostInterrupted = true;
      if ([4403, 4404, 4408].includes(event.code)) {
        this.status("ended", event.code === 4408 ? "Session expired" : "Session is no longer available");
        this.close();
        return;
      }
      this.status("interrupted", "Signaling connection lost; reconnecting automatically");
      this.scheduleSignalingReconnect();
    };
  }

  private scheduleSignalingReconnect(): void {
    if (this.explicitlyClosed || this.signalingReconnectTimer) return;
    const delay = Math.min(30_000, 1_000 * (2 ** Math.min(this.signalingReconnectAttempts, 5))) + Math.floor(Math.random() * 400);
    this.signalingReconnectAttempts += 1;
    this.signalingReconnectTimer = setTimeout(() => {
      this.signalingReconnectTimer = undefined;
      if (this.explicitlyClosed) return;
      this.status("reconnecting", "Reconnecting to the UXR session");
      void this.openSignaling();
    }, delay);
  }

  private handleSignal = async (message: Record<string, unknown>): Promise<void> => {
    if (message.type === "host-ready" && this.peer) {
      if (!this.inputChannel || this.inputChannel.readyState === "closed") {
        this.attachInputChannel(this.peer.createDataChannel("uxr-input", { ordered: true }));
      }
      if (this.peer.signalingState !== "stable") {
        if (this.peer.signalingState === "have-local-offer") await this.peer.setLocalDescription({ type: "rollback" }).catch(() => undefined);
      }
      if (this.peer.signalingState === "stable") {
        if (this.hostInterrupted) {
          this.remoteDescriptionSet = false;
          this.pendingIce = [];
          this.peer.restartIce();
        }
        const offer = await this.peer.createOffer(this.hostInterrupted ? { iceRestart: true } : undefined);
        await this.peer.setLocalDescription(offer);
        this.signaling?.send(JSON.stringify({ type: "offer", description: this.peer.localDescription }));
        this.hostInterrupted = false;
        this.status("negotiating", "Negotiating media connection");
      }
    } else if (message.type === "answer" && message.description) {
      await this.peer?.setRemoteDescription(message.description as RTCSessionDescriptionInit);
      this.remoteDescriptionSet = true;
      await this.flushIce();
    } else if (message.type === "ice" && message.candidate) {
      const candidate = message.candidate as RTCIceCandidateInit;
      if (!this.remoteDescriptionSet) this.pendingIce.push(candidate);
      else await this.peer?.addIceCandidate(candidate).catch(() => undefined);
    } else if (message.type === "peer-disconnected") {
      this.hostInterrupted = true;
      this.status("interrupted", "Execution host disconnected; attempting recovery");
    }
    else if (message.type === "session-ended") { this.status("ended", "Session ended by host"); this.close(); }
  };

  private async flushIce(): Promise<void> {
    while (this.pendingIce.length) await this.peer?.addIceCandidate(this.pendingIce.shift()!).catch(() => undefined);
  }

  private releaseKeys = (): void => {
    if (this.options.inputMode === "desktop") {
      for (const code of this.pressedKeys) this.send({ version: 1, type: "desktop_key", code, pressed: false, shift: false, ctrl: false, sentAt: Date.now() });
      this.pressedKeys.clear();
      this.releasePointer();
    } else {
      this.pressedKeys.clear();
      this.send({ version: 1, type: "key_state", keys: [], sentAt: Date.now() });
    }
  };

  private send(input: InputEnvelope): void {
    if (this.inputChannel?.readyState === "open") this.inputChannel.send(JSON.stringify(input));
  }

  private startGamepadPolling(): void {
    if (this.gamepadFrame) return;
    const poll = () => {
      const pad = navigator.getGamepads?.().find((item) => item?.connected);
      if (pad) {
        this.gamepadWasConnected = true;
        this.send({
          version: 1, type: "gamepad",
          axes: Array.from(pad.axes).slice(0, 8),
          buttons: Array.from(pad.buttons).slice(0, 24).map((button) => button.value),
          sentAt: Date.now()
        });
      } else if (this.gamepadWasConnected) {
        // A disconnected controller must not leave a virtual button or stick held
        // on the execution host. Send one neutral state on the transition.
        this.send({ version: 1, type: "gamepad", axes: [0, 0, 0, 0], buttons: Array(17).fill(0), sentAt: Date.now() });
        this.gamepadWasConnected = false;
      }
      this.gamepadFrame = requestAnimationFrame(poll);
    };
    this.gamepadFrame = requestAnimationFrame(poll);
  }

  close(): void {
    this.explicitlyClosed = true;
    if (this.signalingReconnectTimer) clearTimeout(this.signalingReconnectTimer);
    this.signalingReconnectTimer = undefined;
    if (this.gamepadFrame) cancelAnimationFrame(this.gamepadFrame);
    this.gamepadFrame = 0;
    if (this.gamepadWasConnected) {
      this.send({ version: 1, type: "gamepad", axes: [0, 0, 0, 0], buttons: Array(17).fill(0), sentAt: Date.now() });
      this.gamepadWasConnected = false;
    }
    this.releaseKeys();
    if (this.inputListenersAttached) {
      const target = this.options.keyboardTarget ?? this.options.video.parentElement ?? document.body;
      target.removeEventListener("keydown", this.keyDown);
      target.removeEventListener("keyup", this.keyUp);
      window.removeEventListener("blur", this.releaseKeys);
      this.options.video.removeEventListener("pointerdown", this.pointerDown);
      this.options.video.removeEventListener("pointermove", this.pointerMove);
      this.options.video.removeEventListener("pointerup", this.pointerUp);
      this.options.video.removeEventListener("pointercancel", this.pointerCancel);
      this.options.video.removeEventListener("lostpointercapture", this.pointerCancel);
      this.options.video.removeEventListener("wheel", this.wheel);
      this.inputListenersAttached = false;
    }
    this.inputChannel?.close();
    this.peer?.close();
    this.signaling?.close();
    this.options.video.pause();
    this.options.video.srcObject = null;
    this.inputChannel = undefined;
    this.peer = undefined;
    this.signaling = undefined;
    this.remoteDescriptionSet = false;
    this.pendingIce = [];
    this.lastPointerPoint = null;
    this.pointerButtons = 0;
  }
}
