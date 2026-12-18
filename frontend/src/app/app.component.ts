import { Component, ElementRef, ViewChild, QueryList, ViewChildren, AfterViewInit, OnDestroy, Inject, PLATFORM_ID, HostBinding } from '@angular/core';
import { CommonModule, isPlatformBrowser } from '@angular/common';
import { MenuComponent } from './menu/menu.component';
import { ConfigModalComponent } from './config-modal/config-modal.component';
import { ConfigService } from './services/config.service';
import { DetectionWebSocketService } from './services/detection-websocket.service';
import { NotificationWebSocketService } from './services/notification-websocket.service';
import { PushService } from './services/push.service';
import { NotificationSummary } from './services/notification.service';
import { NotificationsComponent } from './notifications/notifications.component';
import { NotificationDetailComponent } from './notification-detail/notification-detail.component';
import { RecordsComponent } from './records/records.component';
import { computeGrid, CameraGrid } from './services/grid-layout';
import { buildDetectionMap } from './services/detection-map';

// Import the VideoRTC class and register the custom element
import { VideoRTC } from '../assets/video-rtc';

if (typeof customElements !== 'undefined' && !customElements.get('video-rtc')) {
  customElements.define('video-rtc', VideoRTC);
}

interface CameraStream {
  name: string;
  url: string;
  src?: string;
}

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [CommonModule, MenuComponent, ConfigModalComponent, NotificationsComponent, NotificationDetailComponent, RecordsComponent],
  templateUrl: './app.component.html',
  styleUrl: './app.component.css'
})
export class AppComponent implements AfterViewInit, OnDestroy {
  @ViewChild('cameraWall', { static: true }) cameraWall!: ElementRef<HTMLDivElement>;
  @ViewChildren('tileVideo', { read: ElementRef }) tileVideoAnchors?: QueryList<ElementRef<HTMLDivElement>>;

  menuOpen = false;
  configModalOpen = false;
  notificationsOpen = false;
  recordsOpen = false;
  notificationDetailId: string | null = null;
  theme: 'dark' | 'light' = 'dark';
  presentationMode = false;

  streams: CameraStream[] = [];
  loadingStreams = false;
  streamsError = false;
  gridColumns = 1;
  gridRows = 1;
  expanded: CameraStream | null = null;

  detections: Record<string, string> = {};
  private offlinePolling: any = null;
  private frozenPolling: any = null;

  private players: VideoRTC[] = [];
  private expandedOverlay: HTMLElement | null = null;
  private expandedPlayer: VideoRTC | null = null;
  // A control press must never be reinterpreted as "tap outside to close":
  // on touch browsers the backdrop click can arrive after the button gesture.
  private lastControlPointerDownAt = 0;
  private expandedStartTransform = '';
  private expandedTile: HTMLElement | null = null;
  private expandedOfflineOverlay: HTMLElement | null = null;
  private pendingAttach = false;
  private offlineStrikes = new Map<string, number>();
  private frameStates = new Map<string, { hash: string; count: number }>();
  private stoppedStreams = new Set<string>();
  private lastRecoveryAt = new Map<string, number>();
  private frozenFrameCanvas: HTMLCanvasElement | null = null;
  private frozenFrameCtx: CanvasRenderingContext2D | null = null;
  private frozenSeconds = 3;
  private gridObserver: ResizeObserver | null = null;
  private readonly RECOVER_INTERVAL_MS = 15000;
  private minLoadingTimer: any = null;

  @HostBinding('class.presentation') get hasPresentationMode(): boolean {
    return this.presentationMode;
  }

  private onKeydown = (event: KeyboardEvent) => {
    const target = event.target as HTMLElement | null;
    const tag = target ? target.tagName : '';
    const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || !!target?.isContentEditable;
    if (event.key === 'Escape') {
      if (this.presentationMode) {
        this.exitPresentation();
      } else {
        this.closeExpanded();
      }
      return;
    }
    if (!typing && (event.key === 'p' || event.key === 'P')) {
      event.preventDefault();
      this.togglePresentation();
    }
  };

  // Pull-to-refresh (touch) state and handlers
  private pullStartY = 0;
  private pullAtTop = false;
  private pullTriggered = false;
  private readonly PULL_THRESHOLD_PX = 70;

  private onPullStart = (event: TouchEvent): void => {
    const el = this.cameraWall?.nativeElement;
    if (!el || event.touches.length === 0) {
      return;
    }
    this.pullStartY = event.touches[0].clientY;
    this.pullAtTop = el.scrollTop <= 0;
    this.pullTriggered = false;
  };

  private onPullMove = (event: TouchEvent): void => {
    if (!this.pullAtTop || this.pullTriggered || event.touches.length === 0) {
      return;
    }
    const delta = event.touches[0].clientY - this.pullStartY;
    if (delta >= this.PULL_THRESHOLD_PX) {
      this.pullTriggered = true;
      this.refreshCameras();
    }
  };

  constructor(
    private configService: ConfigService,
    private detectionWebSocketService: DetectionWebSocketService,
    private notificationWebSocketService: NotificationWebSocketService,
    private pushService: PushService,
    @Inject(PLATFORM_ID) private platformId: Object
  ) {
    const saved = localStorage.getItem('dashboard-theme');
    if (saved === 'light') {
      this.theme = 'light';
    }
    this.readUrlParams();
    this.applyTheme();
  }

  private readUrlParams(): void {
    if (!isPlatformBrowser(this.platformId)) {
      return;
    }
    const params = new URLSearchParams(window.location.search);
    if (params.get('presentation') === '1') {
      this.presentationMode = true;
    }
    const frozen = Number(params.get('frozen'));
    if (frozen > 0) {
      this.frozenSeconds = frozen;
    }
    const notificationId = params.get('notification');
    if (notificationId) {
      this.notificationDetailId = notificationId;
    }
  }

  ngAfterViewInit(): void {
    this.loadStreams();
    this.startDetectionSocket();
    this.startHealthChecks();
    this.setupNotifications();
    window.addEventListener('keydown', this.onKeydown);
    this.watchGridResize();
    this.setupPullToRefresh();
  }

  ngAfterViewChecked(): void {
    if (this.pendingAttach) {
      const anchors = this.tileVideoAnchors?.toArray() ?? [];
      if (anchors.length >= this.streams.length) {
        this.pendingAttach = false;
        this.attachTilePlayers();
      }
    }
  }

  ngOnDestroy(): void {
    window.removeEventListener('keydown', this.onKeydown);
    const wall = this.cameraWall?.nativeElement;
    wall?.removeEventListener('touchstart', this.onPullStart);
    wall?.removeEventListener('touchmove', this.onPullMove);
    this.detectionWebSocketService.disconnect();
    this.notificationWebSocketService.disconnect();
    this.stopHealthChecks();
    this.disposePlayers();
    this.gridObserver?.disconnect();
    this.gridObserver = null;
    if (this.minLoadingTimer !== null) {
      clearTimeout(this.minLoadingTimer);
      this.minLoadingTimer = null;
    }
    if (this.expandedOverlay) {
      this.expandedOverlay.querySelectorAll('video-rtc').forEach((el) => el.remove());
      this.expandedOverlay.remove();
      this.expandedOverlay = null;
    }
  }

  private applyTheme(): void {
    if (!isPlatformBrowser(this.platformId)) {
      return;
    }
    document.documentElement.classList.toggle('light', this.theme === 'light');
  }

  loadStreams(minDurationMs = 0): void {
    this.loadingStreams = true;
    this.streamsError = false;
    const startedAt = Date.now();
    const settle = (apply: () => void) => {
      if (this.minLoadingTimer !== null) {
        clearTimeout(this.minLoadingTimer);
        this.minLoadingTimer = null;
      }
      const remaining = Math.max(0, minDurationMs - (Date.now() - startedAt));
      if (remaining <= 0) {
        apply();
      } else {
        this.minLoadingTimer = setTimeout(() => {
          this.minLoadingTimer = null;
          apply();
        }, remaining);
      }
    };
    this.configService.getGo2RtcStreams().subscribe({
      next: (list) => {
        // Usa as streams H264 dedicadas ao frontend (compatíveis com Chrome e
        // Firefox). O nome exibido é o nome base (sem o sufixo `_h264`), e a
        // stream real (src) é usada no player.
        const streams = (list ?? [])
          .filter((s: CameraStream) => !!s && !!s.name && String(s.name).toLowerCase().endsWith('_h264'))
          .map((s: CameraStream) => ({
            name: String(s.name).replace(/_h264$/, ''),
            url: s.url,
            src: s.name,
          }));
        const grid = this.computeResponsiveGrid(streams.length);
        settle(() => {
          this.loadingStreams = false;
          this.streams = streams;
          this.gridColumns = grid.columns;
          this.gridRows = grid.rows;
          this.resetPerStreamState();
          this.disposePlayers();
          this.pendingAttach = true;
        });
      },
      error: () => {
        settle(() => {
          this.loadingStreams = false;
          this.streams = [];
          this.streamsError = true;
        });
      }
    });
  }

  refreshCameras(): void {
    this.loadStreams(3000);
  }

  get skeletonTiles(): number[] {
    const count = Math.max(1, this.gridColumns * this.gridRows);
    return Array.from({ length: count }, (_, i) => i);
  }

  private setupPullToRefresh(): void {
    if (!isPlatformBrowser(this.platformId)) {
      return;
    }
    const el = this.cameraWall?.nativeElement;
    if (!el) {
      return;
    }
    el.addEventListener('touchstart', this.onPullStart, { passive: true });
    el.addEventListener('touchmove', this.onPullMove, { passive: true });
  }

  private resetPerStreamState(): void {
    this.offlineStrikes.clear();
    this.frameStates.clear();
    this.stoppedStreams.clear();
    this.lastRecoveryAt.clear();
  }

  private computeResponsiveGrid(count: number): CameraGrid {
    const el = this.cameraWall?.nativeElement;
    let targetAspect = 16 / 9;
    if (el) {
      const width = el.clientWidth;
      const height = el.clientHeight;
      if (width > 0 && height > 0) {
        const containerAspect = width / height;
        if (containerAspect < 1) {
          targetAspect = Math.min(Math.max(containerAspect * (9 / 16), 0.25), 1);
        }
      }
    }
    return computeGrid(Math.max(1, count), targetAspect);
  }

  private watchGridResize(): void {
    if (typeof ResizeObserver === 'undefined') {
      return;
    }
    const el = this.cameraWall?.nativeElement;
    if (!el) {
      return;
    }
    this.gridObserver?.disconnect();
    this.gridObserver = new ResizeObserver(() => {
      if (this.streams.length === 0) {
        return;
      }
      const grid = this.computeResponsiveGrid(this.streams.length);
      if (grid.columns !== this.gridColumns || grid.rows !== this.gridRows) {
        this.gridColumns = grid.columns;
        this.gridRows = grid.rows;
      }
    });
    this.gridObserver.observe(el);
  }

  private attachTilePlayers(): void {
    this.disposePlayers();
    const anchors = this.tileVideoAnchors?.toArray() ?? [];
    for (let i = 0; i < anchors.length; i++) {
      const anchor = anchors[i].nativeElement;
      anchor.replaceChildren();
      if (i < this.streams.length) {
        const player = this.createPlayer(this.streams[i], false);
        anchor.appendChild(player);
        this.players.push(player);
      }
    }
  }

  private createPlayer(stream: CameraStream, withAudio: boolean): VideoRTC {
    const el = document.createElement('video-rtc') as VideoRTC;
    el.style.width = '100%';
    el.style.height = '100%';
    el.style.display = 'block';
    el.media = withAudio ? 'video,audio' : 'video';
    el.src = this.streamSource(stream);
    return el;
  }

  private streamSource(stream: CameraStream): string {
    // O player usa a stream H264 real (src); o nome base é só para exibição.
    const srcName = stream.src ?? stream.name;
    const encoded = encodeURIComponent(srcName);
    if (window.location.protocol === 'https:') {
      return `wss://${window.location.host}/go2rtc/api/ws?src=${encoded}`;
    }
    return `ws://${window.location.hostname}:1984/api/ws?src=${encoded}`;
  }

  private disposePlayers(): void {
    for (const player of this.players) {
      player.remove();
    }
    this.players = [];
  }

  private startDetectionSocket(): void {
    this.detectionWebSocketService.connect();
    this.detectionWebSocketService.messages().subscribe({
      next: (list) => {
        this.detections = buildDetectionMap(list);
      }
    });
  }

  private startHealthChecks(): void {
    this.offlinePolling = setInterval(() => this.checkOffline(), 2000);
    this.frozenPolling = setInterval(() => this.checkFrozen(), 1000);
  }

  private stopHealthChecks(): void {
    if (this.offlinePolling) {
      clearInterval(this.offlinePolling);
      this.offlinePolling = null;
    }
    if (this.frozenPolling) {
      clearInterval(this.frozenPolling);
      this.frozenPolling = null;
    }
  }

  private checkOffline(): void {
    for (let i = 0; i < this.players.length && i < this.streams.length; i++) {
      this.checkPlayerOffline(this.streams[i].name, this.players[i]);
    }
    if (this.expanded && this.expandedPlayer) {
      this.checkPlayerOffline(this.expanded.name, this.expandedPlayer);
    }
    this.updateExpandedOffline();
  }

  private checkPlayerOffline(name: string, player: VideoRTC): void {
    if (this.stoppedStreams.has(name)) {
      this.offlineStrikes.delete(name);
      return;
    }
    const video = player.video;
    const ok = !!video && video.videoWidth > 0 && (video.readyState ?? 0) >= 2;
    const strikes = this.offlineStrikes.get(name) ?? 0;
    if (ok) {
      this.offlineStrikes.delete(name);
    } else {
      this.offlineStrikes.set(name, strikes + 1);
    }
    this.maybeRecover(name, player);
  }

  private checkFrozen(): void {
    for (let i = 0; i < this.players.length && i < this.streams.length; i++) {
      this.checkPlayerFrozen(this.streams[i].name, this.players[i]);
    }
    if (this.expanded && this.expandedPlayer) {
      this.checkPlayerFrozen(this.expanded.name, this.expandedPlayer);
    }
    this.updateExpandedOffline();
  }

  private checkPlayerFrozen(name: string, player: VideoRTC): void {
    if (this.stoppedStreams.has(name) || (player.video && player.video.paused)) {
      this.frameStates.delete(name);
      return;
    }
    const video = player.video;
    if (!video || video.videoWidth <= 0 || (video.readyState ?? 0) < 2) {
      this.frameStates.delete(name);
      return;
    }
    const hash = this.sampleFrameHash(video);
    if (hash === null) {
      this.frameStates.delete(name);
      return;
    }
    const state = this.frameStates.get(name);
    if (state && state.hash === hash) {
      state.count += 1;
      this.frameStates.set(name, state);
    } else {
      this.frameStates.set(name, { hash, count: 1 });
    }
    this.maybeRecover(name, player);
  }

  private sampleFrameHash(video: HTMLVideoElement): string | null {
    try {
      if (!this.frozenFrameCanvas) {
        this.frozenFrameCanvas = document.createElement('canvas');
        this.frozenFrameCanvas.width = 32;
        this.frozenFrameCanvas.height = 18;
        this.frozenFrameCtx = this.frozenFrameCanvas.getContext('2d');
      }
      const ctx = this.frozenFrameCtx;
      if (!ctx) {
        return null;
      }
      ctx.drawImage(video, 0, 0, 32, 18);
      const data = ctx.getImageData(0, 0, 32, 18).data;
      let a = 5381;
      let b = 52711;
      for (let i = 0; i < data.length; i += 16) {
        a = ((a << 5) + a + data[i]) >>> 0;
        b = ((b << 5) + b + data[i + 1]) >>> 0;
      }
      return `${a.toString(36)}-${b.toString(36)}`;
    } catch {
      return null;
    }
  }

  private maybeRecover(name: string, player: VideoRTC): void {
    const offline = (this.offlineStrikes.get(name) ?? 0) >= 3;
    if (!offline) {
      return;
    }
    const now = Date.now();
    if (now - (this.lastRecoveryAt.get(name) ?? 0) < this.RECOVER_INTERVAL_MS) {
      return;
    }
    this.lastRecoveryAt.set(name, now);
    try {
      player.restart();
    } catch (e) {
      console.warn('[streams] recover failed for', name, e);
    }
  }

  isOffline(streamName: string): boolean {
    if (this.stoppedStreams.has(streamName)) {
      return false;
    }
    if ((this.offlineStrikes.get(streamName) ?? 0) >= 3) {
      return true;
    }
    const state = this.frameStates.get(streamName);
    return !!state && state.count >= this.frozenSeconds;
  }

  offlineLabel(streamName: string): string {
    return `Camera ${streamName} is unavailable`;
  }

  private updateExpandedOffline(): void {
    if (!this.expandedOfflineOverlay || !this.expanded) {
      return;
    }
    const show = this.isOffline(this.expanded.name) && !this.isStopped(this.expanded.name);
    this.expandedOfflineOverlay.style.display = show ? 'block' : 'none';
  }

  private smtpeBarsSvgHtml(): string {
    return '<svg class="expanded-offline-bars" viewBox="0 0 700 540" preserveAspectRatio="none" aria-hidden="true">'
      + '<rect x="0" y="0" width="100" height="360" fill="#bebebe"/>'
      + '<rect x="100" y="0" width="100" height="360" fill="#c0be00"/>'
      + '<rect x="200" y="0" width="100" height="360" fill="#00bebd"/>'
      + '<rect x="300" y="0" width="100" height="360" fill="#00bc00"/>'
      + '<rect x="400" y="0" width="100" height="360" fill="#be00bf"/>'
      + '<rect x="500" y="0" width="100" height="360" fill="#bf0000"/>'
      + '<rect x="600" y="0" width="100" height="360" fill="#0000bf"/>'
      + '<rect x="0" y="360" width="100" height="45" fill="#0000bf"/>'
      + '<rect x="100" y="360" width="100" height="45" fill="#030303"/>'
      + '<rect x="200" y="360" width="100" height="45" fill="#be00bf"/>'
      + '<rect x="300" y="360" width="100" height="45" fill="#030303"/>'
      + '<rect x="400" y="360" width="100" height="45" fill="#00bebd"/>'
      + '<rect x="500" y="360" width="100" height="45" fill="#030303"/>'
      + '<rect x="600" y="360" width="100" height="45" fill="#bebebe"/>'
      + '<rect x="0" y="405" width="125" height="135" fill="#003d67"/>'
      + '<rect x="125" y="405" width="125" height="135" fill="#ffffff"/>'
      + '<rect x="250" y="405" width="125" height="135" fill="#3e0076"/>'
      + '<rect x="375" y="405" width="125" height="135" fill="#000000"/>'
      + '<rect x="500" y="405" width="33" height="135" fill="#000000"/>'
      + '<rect x="533" y="405" width="33" height="135" fill="#000000"/>'
      + '<rect x="566" y="405" width="33" height="135" fill="#090909"/>'
      + '<rect x="599" y="405" width="101" height="135" fill="#000000"/>'
      + '</svg>';
  }

  private playerFor(streamName: string): VideoRTC | undefined {
    if (this.expanded?.name === streamName) {
      return this.expandedPlayer ?? undefined;
    }
    const index = this.streams.findIndex((s) => s.name === streamName);
    if (index >= 0 && index < this.players.length) {
      return this.players[index];
    }
    return undefined;
  }

  isStopped(streamName: string): boolean {
    return this.stoppedStreams.has(streamName);
  }

  isPaused(streamName: string): boolean {
    if (this.isStopped(streamName)) {
      return false;
    }
    const player = this.playerFor(streamName);
    return !!player && !!player.video && player.video.paused;
  }

  togglePlay(streamName: string, event: Event): void {
    event.stopPropagation();
    const player = this.playerFor(streamName);
    if (!player) {
      return;
    }
    if (this.stoppedStreams.has(streamName)) {
      this.stoppedStreams.delete(streamName);
      this.offlineStrikes.delete(streamName);
      this.frameStates.delete(streamName);
      try {
        player.restart();
      } catch (e) {
        console.warn('[streams] restart failed for', streamName, e);
      }
      return;
    }
    if (player.video && player.video.paused) {
      player.play();
    } else if (player.video) {
      player.video.pause();
    }
  }

  stopStream(streamName: string, event: Event): void {
    event.stopPropagation();
    const player = this.playerFor(streamName);
    if (!player) {
      return;
    }
    this.stoppedStreams.add(streamName);
    this.offlineStrikes.delete(streamName);
    this.frameStates.delete(streamName);
    try {
      player.stop();
    } catch (e) {
      console.warn('[streams] stop failed for', streamName, e);
    }
  }

  detectionFor(streamName: string): string | undefined {
    return this.detections[streamName];
  }

  private computeFlipTransform(tileRect: DOMRect, hostRect: DOMRect): string {
    const scaleX = tileRect.width / hostRect.width;
    const scaleY = tileRect.height / hostRect.height;
    const dx = tileRect.left + tileRect.width / 2 - (hostRect.left + hostRect.width / 2);
    const dy = tileRect.top + tileRect.height / 2 - (hostRect.top + hostRect.height / 2);
    return `translate(${dx}px, ${dy}px) scale(${scaleX}, ${scaleY})`;
  }

  openStream(stream: CameraStream, event: Event): void {
    if (this.expandedOverlay || this.presentationMode) {
      return;
    }
    const tile = event.currentTarget as HTMLElement;
    const host = this.cameraWall.nativeElement;
    const hostRect = host.getBoundingClientRect();
    const tileRect = tile.getBoundingClientRect();
    if (!hostRect.width || !hostRect.height || !tileRect.width || !tileRect.height) {
      return;
    }

    this.expandedStartTransform = this.computeFlipTransform(tileRect, hostRect);
    this.expandedTile = tile;

    const overlay = document.createElement('div');
    overlay.className = 'expanded-view';
    overlay.style.position = 'fixed';
    overlay.style.left = `${hostRect.left}px`;
    overlay.style.top = `${hostRect.top}px`;
    overlay.style.width = `${hostRect.width}px`;
    overlay.style.height = `${hostRect.height}px`;
    overlay.style.zIndex = '50';
    overlay.style.background = '#000';
    overlay.style.transformOrigin = 'center center';
    overlay.style.cursor = 'pointer';
    overlay.style.borderRadius = '8px';
    overlay.style.overflow = 'hidden';
    overlay.style.transform = this.expandedStartTransform;
    overlay.style.transition = 'none';

    // Dedicated backdrop owns the "tap outside to close" gesture. Keeping that
    // listener on the overlay itself made every tap inside the expanded player
    // ambiguous on touch browsers: if the click was retargeted (pointer capture,
    // SVG child, WKWebView gesture) the overlay handler treated it as a tap on
    // the background. Buttons are always above the backdrop, so their events
    // can never be mistaken for a close gesture.
    const backdrop = document.createElement('div');
    backdrop.className = 'expanded-backdrop';
    backdrop.addEventListener('click', () => {
      // `click` arrives after the control gesture. If a button was just
      // pressed, this is the tail of that tap (retargeted by the touch
      // browser), not a request to close.
      if (Date.now() - this.lastControlPointerDownAt < 250) {
        return;
      }
      this.closeExpanded();
    });
    overlay.appendChild(backdrop);

    // Android Chrome promotes <video> to a native compositing layer that is
    // drawn on top of regular DOM regardless of z-index. Keeping the player in
    // the same box as the buttons let that layer cover (and swallow taps on)
    // the controls -- the "whole frame flashes" symptom. Give the player its
    // own zone that ends ABOVE a separate, opaque control bar so the two can
    // never overlap.
    const videoZone = document.createElement('div');
    videoZone.className = 'expanded-video-zone';

    const player = this.createPlayer(stream, true);
    this.expandedPlayer = player;
    videoZone.appendChild(player);

    const offline = document.createElement('div');
    offline.className = 'expanded-offline';
    offline.style.display = 'none';
    offline.innerHTML = this.smtpeBarsSvgHtml();
    const offlineLabel = document.createElement('span');
    offlineLabel.className = 'expanded-offline-label';
    offlineLabel.textContent = this.offlineLabel(stream.name);
    offline.appendChild(offlineLabel);
    videoZone.appendChild(offline);
    this.expandedOfflineOverlay = offline;

    const label = document.createElement('span');
    label.className = 'expanded-label';
    label.textContent = stream.name;
    videoZone.appendChild(label);

    overlay.appendChild(videoZone);
    overlay.appendChild(this.buildExpandedControls(stream.name, player));

    host.appendChild(overlay);
    host.style.overflowY = 'hidden';
    this.expandedOverlay = overlay;
    this.expanded = { name: stream.name, url: stream.url };

    requestAnimationFrame(() => {
      overlay.style.transition = 'transform 0.55s cubic-bezier(0.4, 0, 0.2, 1), opacity 0.3s ease, border-radius 0.55s cubic-bezier(0.4, 0, 0.2, 1)';
      overlay.style.transform = 'translate(0, 0) scale(1)';
      overlay.style.borderRadius = '0';
    });
  }

  private buildExpandedControls(streamName: string, player: VideoRTC): HTMLElement {
    const controls = document.createElement('div');
    controls.className = 'expanded-controls';

    // Two pre-rendered icons toggled via `display` so the DOM node under a
    // pointer is never replaced mid-gesture (replacing it breaks click/tap
    // delivery on mobile browsers).
    const playBtn = document.createElement('button');
    playBtn.className = 'expanded-btn';
    playBtn.type = 'button';
    const playIconPause = document.createElement('span');
    playIconPause.innerHTML = this.playPauseIcon(true);
    const playIconResume = document.createElement('span');
    playIconResume.innerHTML = this.playPauseIcon(false);
    playIconResume.style.display = 'none';
    playBtn.appendChild(playIconPause);
    playBtn.appendChild(playIconResume);
    playBtn.title = 'Pausar';
    // These buttons belong to the expanded player instance. Resolving through
    // playerFor() here made the action fall through to the tile whenever the
    // overlay was closing (this.expanded already null), so taps appeared to
    // control the small player instead. Always use the captured instance.
    const syncPlayBtn = () => {
      const willPause = !(player.video?.paused ?? true);
      playIconPause.style.display = willPause ? '' : 'none';
      playIconResume.style.display = willPause ? 'none' : '';
      playBtn.title = willPause ? 'Pausar' : 'Reproduzir';
    };
    const playAction = () => {
      const target = player;
      if (!target.video) {
        return;
      }
      const willPause = !target.video.paused;
      if (willPause) {
        target.video.pause();
      } else if (this.isStopped(streamName)) {
        target.restart();
        this.stoppedStreams.delete(streamName);
        this.offlineStrikes.delete(streamName);
        this.frameStates.delete(streamName);
      } else {
        target.play();
      }
      syncPlayBtn();
    };
    this.bindControlAction(playBtn, playAction);
    controls.appendChild(playBtn);

    const stopBtn = document.createElement('button');
    stopBtn.className = 'expanded-btn';
    stopBtn.type = 'button';
    stopBtn.title = 'Parar';
    stopBtn.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="6" width="12" height="12"/></svg>';
    this.bindControlAction(stopBtn, () => {
      const target = player;
      if (!target) {
        return;
      }
      if (this.isStopped(streamName)) {
        this.stoppedStreams.delete(streamName);
        this.offlineStrikes.delete(streamName);
        this.frameStates.delete(streamName);
        try {
          target.restart();
        } catch (err) {
          console.warn('[streams] restart failed for', streamName, err);
        }
      } else {
        this.stopStream(streamName, new Event('stop'));
      }
    });
    controls.appendChild(stopBtn);

    const muteBtn = document.createElement('button');
    muteBtn.className = 'expanded-btn';
    muteBtn.type = 'button';
    const muteIconOn = document.createElement('span');
    muteIconOn.innerHTML = this.muteIcon(true);
    const muteIconOff = document.createElement('span');
    muteIconOff.innerHTML = this.muteIcon(false);
    muteIconOff.style.display = 'none';
    muteBtn.appendChild(muteIconOn);
    muteBtn.appendChild(muteIconOff);
    const syncMuteBtn = () => {
      const muted = !!player.video?.muted;
      muteIconOn.style.display = muted ? '' : 'none';
      muteIconOff.style.display = muted ? 'none' : '';
      muteBtn.title = muted ? 'Com som' : 'Mudo';
    };
    syncMuteBtn();
    player.addEventListener('volumechange', syncMuteBtn);
    this.bindControlAction(muteBtn, () => {
      if (!player.video) {
        return;
      }
      const willUnmute = player.video.muted;
      player.video.muted = !player.video.muted;
      if (willUnmute && player.video.paused) {
        // Playback was paused (e.g. after stop). Restart now that we have a
        // user gesture; do NOT call the generic play() fallback here, which
        // would re-mute on mobile autoplay restrictions.
        try {
          player.restart();
        } catch (err) {
          console.warn('[streams] restart after unmute failed for', streamName, err);
        }
      }
      syncMuteBtn();
    });
    controls.appendChild(muteBtn);

    return controls;
  }

  /**
   * Binds a control action to `pointerdown` and `click`. `pointerdown` fires on
   * press, so it is not swallowed when the element moves under the cursor
   * (e.g. during the FLIP expand animation); the pointer is captured so the
   * follow-up `pointerup`/`click` are also delivered to this button instead of
   * whatever element ended up under the finger/cursor.
   *
   * Dedupe uses a flag released by a timer, never event timestamps: some mobile
   * browsers report `pointerdown` and `click` timeStamps on different epochs,
   * which made the comparison fail and ran the action twice (the first tap
   * looked inert). `pointercancel` also keeps the flag, because WebKit/iOS
   * standalone PWAs can cancel the pointer and still deliver a `click`.
   * Keyboard activation (Enter/Space) has no recent pointer press and still
   * runs the action.
   */
  private bindControlAction(btn: HTMLButtonElement, action: () => void): void {
    const POINTER_CLICK_SUPPRESS_MS = 1500;
    let suppressClick = false;
    let resetTimer: number | undefined;

    const releaseClickSuppression = () => {
      suppressClick = false;
      if (resetTimer !== undefined) {
        window.clearTimeout(resetTimer);
        resetTimer = undefined;
      }
    };

    btn.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      try {
        btn.setPointerCapture(e.pointerId);
      } catch {
        // pointer capture is best-effort (older browsers / synthetic events)
      }
      releaseClickSuppression();
      suppressClick = true;
      this.lastControlPointerDownAt = Date.now();
      resetTimer = window.setTimeout(releaseClickSuppression, POINTER_CLICK_SUPPRESS_MS);
      action();
    });
    btn.addEventListener('pointerup', (e) => {
      e.stopPropagation();
    });
    btn.addEventListener('pointercancel', (e) => {
      e.stopPropagation();
      // Keep suppressClick: the click that follows a cancelled pointer must
      // still be recognized as part of the same tap.
    });
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      e.preventDefault();
      if (suppressClick) {
        releaseClickSuppression();
        return;
      }
      action();
    });
  }

  private muteIcon(muted: boolean): string {
    if (muted) {
      return '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>';
    }
    return '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>';
  }

  private playPauseIcon(isPause: boolean): string {
    if (isPause) {
      return '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="5" width="4" height="14"/><rect x="14" y="5" width="4" height="14"/></svg>';
    }
    return '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"/></svg>';
  }

  private closeExpanded(): void {
    if (!this.expandedOverlay) {
      return;
    }
    const overlay = this.expandedOverlay;
    const host = this.cameraWall.nativeElement;
    const hostRect = host.getBoundingClientRect();
    const tileRect = this.expandedTile ? this.expandedTile.getBoundingClientRect() : null;
    const toTransform =
      tileRect && hostRect.width && hostRect.height && tileRect.width && tileRect.height
        ? this.computeFlipTransform(tileRect, hostRect)
        : this.expandedStartTransform;
    this.expanded = null;
    this.expandedPlayer = null;
    this.expandedTile = null;
    this.expandedOfflineOverlay = null;
    host.style.overflowY = '';
    overlay.style.borderRadius = '8px';
    overlay.style.transform = toTransform;
    const toRemove = overlay;
    setTimeout(() => {
      toRemove.querySelectorAll('video-rtc').forEach((el) => el.remove());
      toRemove.remove();
      if (this.expandedOverlay === toRemove) {
        this.expandedOverlay = null;
      }
    }, 600);
  }

  toggleMenu(): void {
    this.menuOpen = !this.menuOpen;
  }

  closeMenu(): void {
    this.menuOpen = false;
  }

  openConfigs(): void {
    this.configModalOpen = true;
  }

  closeConfigModal(): void {
    this.configModalOpen = false;
    this.loadStreams();
  }

  openNotifications(): void {
    this.notificationsOpen = true;
    this.requestNotificationPermission();
  }

  closeNotifications(): void {
    this.notificationsOpen = false;
  }

  openRecords(): void {
    this.recordsOpen = true;
  }

  closeRecords(): void {
    this.recordsOpen = false;
  }

  openNotificationDetail(id: string): void {
    this.notificationDetailId = id;
  }

  closeNotificationDetail(): void {
    this.notificationDetailId = null;
  }

  openListFromNotification(): void {
    this.notificationDetailId = null;
    this.openNotifications();
  }

  private setupNotifications(): void {
    if (!isPlatformBrowser(this.platformId)) {
      return;
    }
    this.notificationWebSocketService.connect();
    this.notificationWebSocketService.messages().subscribe((summary) => {
      this.showBrowserNotification(summary);
    });
    this.pushService.init();
    this.pushService.notificationClicked$.subscribe((id) => {
      this.openNotificationDetail(id);
    });
  }

  private showBrowserNotification(summary: NotificationSummary): void {
    if (!isPlatformBrowser(this.platformId)) {
      return;
    }
    if (!('Notification' in window) || Notification.permission !== 'granted') {
      return;
    }
    try {
      const notification = new Notification(summary.summary || 'Nova notificação', {
        body: summary.sender,
        tag: summary.id
      });
      notification.onclick = () => {
        window.focus();
        this.openNotificationDetail(summary.id);
        notification.close();
      };
    } catch (e) {
      // ignore notification failures
    }
  }

  private requestNotificationPermission(): void {
    if (!isPlatformBrowser(this.platformId)) {
      return;
    }
    if ('Notification' in window && Notification.permission === 'default') {
      Notification.requestPermission().catch(() => {});
    }
  }

  enterPresentation(): void {
    this.presentationMode = true;
    this.closeMenu();
    this.closeExpanded();
  }

  exitPresentation(): void {
    this.presentationMode = false;
  }

  togglePresentation(): void {
    if (this.presentationMode) {
      this.exitPresentation();
    } else {
      this.enterPresentation();
    }
  }

  toggleTheme(): void {
    this.theme = this.theme === 'dark' ? 'light' : 'dark';
    localStorage.setItem('dashboard-theme', this.theme);
    this.applyTheme();
  }
}