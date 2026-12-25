import { Component, EventEmitter, Input, Output, OnChanges, SimpleChanges } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Subscription } from 'rxjs';
import { NotificationService, NotificationSummary } from '../services/notification.service';
import { NotificationWebSocketService } from '../services/notification-websocket.service';

@Component({
  selector: 'app-notifications',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './notifications.component.html',
  styleUrl: './notifications.component.css'
})
export class NotificationsComponent implements OnChanges {
  @Input() open = false;
  @Output() close = new EventEmitter<void>();

  tab: 'notifications' | 'logs' = 'notifications';
  all: NotificationSummary[] = [];
  kinds: string[] = [];
  selectedKind = 'all';
  selectedDate = '';
  selectedHour = '';
  today = new Date().toISOString().substring(0, 10); // yyyy-MM-dd
  searchText = '';
  expandedId: string | null = null;
  expandedLogId: string | null = null;
  loadingLogId: string | null = null;
  loadingMore = false;
  hasMore = false;
  lightboxId: string | null = null;
  lightboxGallery: NotificationSummary[] = [];
  lightboxMediaLoading = false;
  private nextCursor: string | null = null;
  private readonly pageSize = 100;
  private logContents = new Map<string, string>();
  private loadedMedia = new Set<string>();

  constructor(
    private notificationService: NotificationService,
    private ws: NotificationWebSocketService
  ) {}

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['open'] && this.open) {
      this.resetAndLoad();
      this.subscribeToLive();
      this.loadKinds();
    } else if (changes['open'] && !this.open) {
      this.unsubscribeFromLive();
    }
  }

  selectTab(tab: 'notifications' | 'logs'): void {
    if (this.tab === tab) {
      return;
    }
    this.tab = tab;
    this.closeLightbox();
    this.resetAndLoad();
  }

  onSearch(): void {
    this.resetAndLoad();
  }

  onFilterChange(): void {
    this.resetAndLoad();
  }

  private kindParam(): string | undefined {
    return this.selectedKind !== 'all' ? this.selectedKind : undefined;
  }

  private dateParam(): string | undefined {
    return this.selectedDate || undefined;
  }

  private hourParam(): string | undefined {
    if (this.selectedHour !== '' && this.selectedHour !== null && this.selectedHour !== undefined) {
      return String(this.selectedHour).padStart(2, '0');
    }
    return undefined;
  }

  private resetAndLoad(): void {
    this.closeLightbox();
    this.all = [];
    this.nextCursor = null;
    this.hasMore = true;
    this.loadingMore = false;
    this.loadHistory();
  }

  private loadHistory(): void {
    this.notificationService
      .getNotifications(this.tab, this.pageSize, undefined, this.searchText || undefined,
        this.kindParam(), this.dateParam(), this.hourParam())
      .subscribe({
        next: (page) => {
          this.all = page.items;
          this.nextCursor = page.nextCursor;
          this.hasMore = page.hasMore;
        },
        error: () => {
          this.loadingMore = false;
        }
      });
  }

  loadMore(): void {
    if (this.loadingMore || !this.hasMore || !this.nextCursor) {
      return;
    }
    this.fetchNextPage();
  }

  private fetchNextPage(onLoaded?: () => void): void {
    this.loadingMore = true;
    this.notificationService
      .getNotifications(this.tab, this.pageSize, this.nextCursor ?? undefined, this.searchText || undefined,
        this.kindParam(), this.dateParam(), this.hourParam())
      .subscribe({
        next: (page) => {
          const existing = new Set(this.all.map((n) => n.id));
          const fresh = page.items.filter((n) => !existing.has(n.id));
          this.all.push(...fresh);
          if (this.lightboxId !== null) {
            const known = new Set(this.lightboxGallery.map((n) => n.id));
            this.lightboxGallery.push(...fresh.filter((n) => this.isGalleryItem(n) && !known.has(n.id)));
          }
          this.nextCursor = page.nextCursor;
          this.hasMore = page.hasMore;
          this.loadingMore = false;
          if (onLoaded) {
            onLoaded();
          }
        },
        error: () => {
          this.loadingMore = false;
        }
      });
  }

  onScroll(event: Event): void {
    const el = event.target as HTMLElement;
    if (el.scrollTop + el.clientHeight >= el.scrollHeight - 200) {
      this.loadMore();
    }
  }

  private liveSub: Subscription | null = null;

  private subscribeToLive(): void {
    if (this.liveSub) {
      return;
    }
    this.liveSub = this.ws.messages().subscribe((summary) => {
      if (!summary || !summary.id) {
        return;
      }
      const isLog = summary.mediaType === 'DOCUMENT';
      if (this.tab === 'logs' && !isLog) {
        return;
      }
      if (!this.all.some((n) => n.id === summary.id)) {
        this.all.unshift(summary);
      }
    });
  }

  private unsubscribeFromLive(): void {
    if (this.liveSub) {
      this.liveSub.unsubscribe();
      this.liveSub = null;
    }
  }

  private loadKinds(): void {
    this.notificationService.getKinds().subscribe({
      next: (kinds) => {
        this.kinds = kinds;
      },
      error: () => {
        this.kinds = [];
      }
    });
  }

  filteredLogs(): NotificationSummary[] {
    return this.all;
  }

  /** Uma notificação é de detecção quando veio do object-detection com foto ou gif. */
  isDetection(n: NotificationSummary): boolean {
    return n.sender === 'object-detection' && (n.mediaType === 'PHOTO' || n.mediaType === 'ANIMATION');
  }

  /** Lista de detecções (foto/gif) para a galeria, na ordem em que vieram. */
  detections(): NotificationSummary[] {
    return this.all.filter((n) => this.isDetection(n));
  }

  /** Qualquer notificação com foto ou animação pode ser exibida no lightbox. */
  private isGalleryItem(n: NotificationSummary): boolean {
    return this.isMedia(n) && !!n.fileId;
  }

  private galleryFromList(): NotificationSummary[] {
    return this.all.filter((n) => this.isGalleryItem(n));
  }

  /** Índice mantido para compatibilidade, derivado do id atual na galeria aberta. */
  get lightboxIndex(): number | null {
    if (this.lightboxId === null) {
      return null;
    }
    const index = this.lightboxGallery.findIndex((n) => n.id === this.lightboxId);
    return index >= 0 ? index : null;
  }

  set lightboxIndex(value: number | null) {
    if (value === null) {
      this.closeLightbox();
    } else {
      this.openLightbox(value);
    }
  }

  private showLightboxItem(item: NotificationSummary): void {
    this.lightboxId = item.id;
    this.lightboxMediaLoading = this.isGalleryItem(item);
  }

  openLightbox(index: number): void {
    const list = this.galleryFromList();
    const item = list[index];
    if (item) {
      this.lightboxGallery = [...list];
      this.showLightboxItem(item);
    }
  }

  /** Abre o lightbox na notificação clicada, preservando a ordem do momento da abertura. */
  openLightboxForNotification(n: NotificationSummary): void {
    const list = this.galleryFromList();
    if (!list.some((d) => d.id === n.id)) {
      const position = this.all.findIndex((d) => d.id === n.id);
      if (position >= 0) {
        list.splice(position, 0, n);
      } else {
        list.unshift(n);
      }
    }
    this.lightboxGallery = list;
    this.showLightboxItem(n);
  }

  closeLightbox(): void {
    this.lightboxId = null;
    this.lightboxGallery = [];
    this.lightboxMediaLoading = false;
  }

  lightboxItem(): NotificationSummary | null {
    if (this.lightboxId === null) {
      return null;
    }
    return this.lightboxGallery.find((n) => n.id === this.lightboxId) ?? null;
  }

  hasPrevLightbox(): boolean {
    const index = this.lightboxIndex;
    return index !== null && index > 0;
  }

  hasNextLightbox(): boolean {
    const index = this.lightboxIndex;
    if (index === null) {
      return false;
    }
    if (index < this.lightboxGallery.length - 1) {
      return true;
    }
    return this.hasMore && !!this.nextCursor;
  }

  prevLightbox(): void {
    const index = this.lightboxIndex;
    if (index !== null && index > 0) {
      this.showLightboxItem(this.lightboxGallery[index - 1]);
    }
  }

  nextLightbox(): void {
    const index = this.lightboxIndex;
    if (index === null) {
      return;
    }
    if (index < this.lightboxGallery.length - 1) {
      this.showLightboxItem(this.lightboxGallery[index + 1]);
      return;
    }
    this.loadNextDetectionForGallery();
  }

  /** Na última detecção carregada, busca a próxima página até achar uma detecção ou esgotar as páginas. */
  private loadNextDetectionForGallery(): void {
    if (this.lightboxId === null || this.loadingMore || !this.hasMore || !this.nextCursor) {
      return;
    }
    const currentId = this.lightboxId;
    this.fetchNextPage(() => {
      if (this.lightboxId !== currentId) {
        return;
      }
      const index = this.lightboxGallery.findIndex((n) => n.id === currentId);
      if (index < 0) {
        return;
      }
      if (index < this.lightboxGallery.length - 1) {
        this.showLightboxItem(this.lightboxGallery[index + 1]);
        return;
      }
      if (this.hasMore && this.nextCursor) {
        this.loadNextDetectionForGallery();
      }
    });
  }

  onLightboxMediaLoaded(id: string): void {
    if (this.lightboxId === id) {
      this.lightboxMediaLoading = false;
    }
  }

  isLightboxMediaLoading(): boolean {
    const item = this.lightboxItem();
    return !!item && this.isGalleryItem(item) && this.lightboxMediaLoading;
  }

  mediaUrl(n: NotificationSummary): string | null {
    if (!n.fileId) {
      return null;
    }
    const base = this.notificationService.mediaUrl(n.fileId);
    return n.filename ? `${base}?filename=${encodeURIComponent(n.filename)}` : base;
  }

  isMedia(n: NotificationSummary): boolean {
    return n.mediaType === 'PHOTO' || n.mediaType === 'ANIMATION';
  }

  isExpanded(n: NotificationSummary): boolean {
    return this.expandedId === n.id;
  }

  toggleExpand(n: NotificationSummary): void {
    this.expandedId = this.isExpanded(n) ? null : n.id;
  }

  onMediaLoaded(id: string): void {
    this.loadedMedia.add(id);
  }

  isMediaLoading(n: NotificationSummary): boolean {
    return this.isMedia(n) && !!n.fileId && !this.loadedMedia.has(n.id);
  }

  openMedia(n: NotificationSummary): void {
    const url = this.mediaUrl(n);
    if (url) {
      window.open(url, '_blank');
    }
  }

  isLogExpanded(n: NotificationSummary): boolean {
    return this.expandedLogId === n.id;
  }

  isLogLoading(n: NotificationSummary): boolean {
    return this.loadingLogId === n.id;
  }

  logContent(n: NotificationSummary): string {
    return this.logContents.get(n.id) ?? '';
  }

  toggleLog(n: NotificationSummary): void {
    if (this.isLogExpanded(n)) {
      this.expandedLogId = null;
      return;
    }
    this.expandedLogId = n.id;
    if (!this.logContents.has(n.id) && n.fileId) {
      this.loadLogContent(n);
    }
  }

  private loadLogContent(n: NotificationSummary): void {
    this.loadingLogId = n.id;
    this.notificationService.getMediaText(n.fileId!).subscribe({
      next: (text) => {
        this.logContents.set(n.id, text);
        this.loadingLogId = null;
      },
      error: () => {
        this.logContents.set(n.id, '(falha ao carregar o conteúdo do log)');
        this.loadingLogId = null;
      }
    });
  }

  senderLabel(sender: string): string {
    return sender === 'object-detection' ? 'Detecção' : sender === 'recorder' ? 'Recorder' : sender === 'live-transmission' ? 'Live' : sender;
  }

  timeOf(n: NotificationSummary): string {
    const d = new Date(n.timestamp);
    const dd = String(d.getDate()).padStart(2, '0');
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const yyyy = d.getFullYear();
    const hh = String(d.getHours()).padStart(2, '0');
    const mi = String(d.getMinutes()).padStart(2, '0');
    return `${dd}/${mm}/${yyyy} ${hh}:${mi}`;
  }

  dayLabel(n: NotificationSummary): string {
    const d = new Date(n.timestamp);
    const dd = String(d.getDate()).padStart(2, '0');
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const yyyy = d.getFullYear();
    const weekdays = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];
    return `${weekdays[d.getDay()]} - ${dd}/${mm}/${yyyy}`;
  }

  isNewDay(index: number): boolean {
    if (index <= 0) {
      return true;
    }
    const prev = new Date(this.all[index - 1].timestamp);
    const cur = new Date(this.all[index].timestamp);
    return prev.getFullYear() !== cur.getFullYear()
      || prev.getMonth() !== cur.getMonth()
      || prev.getDate() !== cur.getDate();
  }

  sizeLabel(n: NotificationSummary): string {
    if (n.size == null || n.size <= 0) {
      return '';
    }
    const kb = Math.round((n.size / 1024) * 10) / 10;
    return `(${kb}Kb)`;
  }

  onClose(): void {
    this.close.emit();
  }
}
