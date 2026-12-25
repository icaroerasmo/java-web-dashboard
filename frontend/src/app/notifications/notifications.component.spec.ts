import { ComponentFixture, TestBed } from '@angular/core/testing';
import { of, Subject } from 'rxjs';
import { NotificationsComponent } from './notifications.component';
import { NotificationService, NotificationSummary, NotificationPage } from '../services/notification.service';
import { NotificationWebSocketService } from '../services/notification-websocket.service';

describe('NotificationsComponent', () => {
  let component: NotificationsComponent;
  let fixture: ComponentFixture<NotificationsComponent>;
  let notificationService: jasmine.SpyObj<NotificationService>;

  function summary(id: string, timestamp: number): NotificationSummary {
    return {
      id, sender: 'recorder', mediaType: 'DOCUMENT', kind: 'log',
      summary: 'summary ' + id, fileId: 'file' + id, filename: 'log.txt',
      sentAt: null, timestamp, date: '2026-09-25', hour: '10', size: 1024,
      personNames: null
    };
  }

  function page(items: NotificationSummary[], nextCursor: string | null = null, hasMore = false) {
    return { items, nextCursor, hasMore };
  }

  function detection(id: string, timestamp: number): NotificationSummary {
    return { ...summary(id, timestamp), sender: 'object-detection', mediaType: 'PHOTO' };
  }

  beforeEach(async () => {
    notificationService = jasmine.createSpyObj('NotificationService', ['getNotifications', 'getKinds', 'mediaUrl', 'getMediaText']);
    notificationService.mediaUrl.and.returnValue('/api/notifications/media/x');
    notificationService.getMediaText.and.returnValue(of('log content'));
    notificationService.getKinds.and.returnValue(of([]));
    await TestBed.configureTestingModule({
      imports: [NotificationsComponent],
      providers: [
        { provide: NotificationService, useValue: notificationService },
        { provide: NotificationWebSocketService, useValue: { messages: () => of(null) } }
      ]
    }).compileComponents();
    fixture = TestBed.createComponent(NotificationsComponent);
    component = fixture.componentInstance;
  });

  it('loads the first page of notifications on open', () => {
    notificationService.getNotifications.and.returnValue(of(page([summary('n1', 3000)], 'cur1', true)));
    component.open = true;
    component.ngOnChanges({
      open: { currentValue: true, previousValue: false, firstChange: true, isFirstChange: () => true }
    } as any);

    expect(notificationService.getNotifications).toHaveBeenCalledWith('notifications', 100, undefined, undefined, undefined, undefined, undefined);
    expect(component.all.length).toBe(1);
  });

  it('loadMore appends older items and dedupes by id', () => {
    component.all = [summary('n3', 3000), summary('n2', 2000)];
    (component as any).nextCursor = 'cur1';
    component.hasMore = true;
    notificationService.getNotifications.and.returnValue(of(page([summary('n2', 2000), summary('n1', 1000)], 'cur2', false)));

    component.loadMore();

    expect(notificationService.getNotifications).toHaveBeenCalledWith('notifications', 100, 'cur1', undefined, undefined, undefined, undefined);
    expect(component.all.map((n) => n.id)).toEqual(['n3', 'n2', 'n1']);
    expect(component.hasMore).toBeFalse();
  });

  it('loadMore does nothing while exhausted or without cursor', () => {
    component.all = [summary('n1', 1000)];
    component.hasMore = false;
    (component as any).nextCursor = null;
    component.loadMore();
    expect(notificationService.getNotifications).not.toHaveBeenCalled();
  });

  it('selectTab loads logs with type=logs', () => {
    notificationService.getNotifications.and.returnValue(of(page([summary('n1', 1000)])));
    component.selectTab('logs');

    expect(component.tab).toBe('logs');
    expect(notificationService.getNotifications).toHaveBeenCalledWith('logs', 100, undefined, undefined, undefined, undefined, undefined);
  });

  it('onSearch reloads passing the text query', () => {
    notificationService.getNotifications.and.returnValue(of(page([])));
    component.searchText = 'disco cheio';
    component.onSearch();

    expect(notificationService.getNotifications).toHaveBeenCalledWith('notifications', 100, undefined, 'disco cheio', undefined, undefined, undefined);
  });

  it('onScroll triggers loadMore near the bottom', () => {
    component.all = [summary('n1', 1000)];
    (component as any).nextCursor = 'cur1';
    component.hasMore = true;
    notificationService.getNotifications.and.returnValue(of(page([])));
    const el = { scrollTop: 800, clientHeight: 200, scrollHeight: 1000 } as HTMLElement;

    component.onScroll({ target: el } as any);

    expect(notificationService.getNotifications).toHaveBeenCalled();
  });

  it('sizeLabel formats bytes as Kb with one decimal', () => {
    expect(component.sizeLabel({ ...summary('n1', 1000), size: 1843 })).toBe('(1.8Kb)');
    expect(component.sizeLabel({ ...summary('n1', 1000), size: 1536 })).toBe('(1.5Kb)');
    expect(component.sizeLabel({ ...summary('n1', 1000), size: 1024 })).toBe('(1Kb)');
    expect(component.sizeLabel({ ...summary('n1', 1000), size: 0 })).toBe('');
    expect(component.sizeLabel({ ...summary('n1', 1000), size: null })).toBe('');
  });

  it('isDetection aceita só foto/gif do object-detection', () => {
    expect(component.isDetection({ ...summary('n1', 1000), sender: 'object-detection', mediaType: 'PHOTO' })).toBeTrue();
    expect(component.isDetection({ ...summary('n2', 1000), sender: 'object-detection', mediaType: 'ANIMATION' })).toBeTrue();
    expect(component.isDetection({ ...summary('n3', 1000), sender: 'object-detection', mediaType: 'DOCUMENT' })).toBeFalse();
    expect(component.isDetection({ ...summary('n4', 1000), sender: 'recorder', mediaType: 'PHOTO' })).toBeFalse();
    expect(component.isDetection({ ...summary('n5', 1000), sender: 'live-transmission', mediaType: 'PHOTO' })).toBeFalse();
  });

  it('detections filtra apenas as notificações de detecção', () => {
    component.all = [
      { ...summary('n1', 1000), sender: 'object-detection', mediaType: 'PHOTO' },
      { ...summary('n2', 1000), sender: 'recorder', mediaType: 'DOCUMENT' },
      { ...summary('n3', 1000), sender: 'object-detection', mediaType: 'ANIMATION' }
    ];
    expect(component.detections().map((n) => n.id)).toEqual(['n1', 'n3']);
  });

  it('lightbox navega entre detecções com prev/next e respeita as bordas', () => {
    component.all = [
      { ...summary('n1', 1000), sender: 'object-detection', mediaType: 'PHOTO' },
      { ...summary('n2', 1000), sender: 'object-detection', mediaType: 'PHOTO' },
      { ...summary('n3', 1000), sender: 'object-detection', mediaType: 'ANIMATION' }
    ];

    component.openLightbox(0);
    expect(component.lightboxItem()?.id).toBe('n1');
    expect(component.hasPrevLightbox()).toBeFalse();
    expect(component.hasNextLightbox()).toBeTrue();

    component.nextLightbox();
    expect(component.lightboxItem()?.id).toBe('n2');

    component.nextLightbox();
    expect(component.lightboxItem()?.id).toBe('n3');
    expect(component.hasNextLightbox()).toBeFalse();

    component.prevLightbox();
    expect(component.lightboxItem()?.id).toBe('n2');

    component.closeLightbox();
    expect(component.lightboxItem()).toBeNull();
  });

  it('openLightboxForNotification abre no índice da detecção correta', () => {
    component.all = [
      { ...summary('n1', 1000), sender: 'object-detection', mediaType: 'PHOTO' },
      { ...summary('n2', 1000), sender: 'recorder', mediaType: 'DOCUMENT' },
      { ...summary('n3', 1000), sender: 'object-detection', mediaType: 'ANIMATION' }
    ];

    component.openLightboxForNotification({ ...summary('n3', 1000), sender: 'object-detection', mediaType: 'ANIMATION' });

    // n3 é a 2ª detecção (índice 1), pois n2 (DOCUMENT) é ignorada.
    expect(component.lightboxIndex).toBe(1);
    expect(component.lightboxItem()?.id).toBe('n3');
  });

  it('nextLightbox na última detecção carregada busca a próxima página', () => {
    component.all = [detection('d1', 3000), detection('d2', 2000), summary('log1', 1500)];
    (component as any).nextCursor = 'cur1';
    component.hasMore = true;
    notificationService.getNotifications.and.returnValue(
      of(page([summary('log2', 1000), detection('d3', 500)], 'cur2', true)));
    component.openLightbox(1);

    expect(component.hasNextLightbox()).toBeTrue();

    component.nextLightbox();

    expect(notificationService.getNotifications).toHaveBeenCalledWith('notifications', 100, 'cur1', undefined, undefined, undefined, undefined);
    expect(component.lightboxIndex).toBe(2);
    expect(component.lightboxItem()?.id).toBe('d3');
    expect(component.hasMore).toBeTrue();
  });

  it('nextLightbox continua buscando quando a página não tem detecção', () => {
    component.all = [detection('d1', 3000)];
    (component as any).nextCursor = 'cur1';
    component.hasMore = true;
    notificationService.getNotifications.and.returnValues(
      of(page([summary('log1', 2000)], 'cur2', true)),
      of(page([detection('d2', 1000)], 'cur3', false)));
    component.openLightbox(0);

    component.nextLightbox();

    expect(notificationService.getNotifications).toHaveBeenCalledTimes(2);
    expect(notificationService.getNotifications.calls.first().args)
      .toEqual(['notifications', 100, 'cur1', undefined, undefined, undefined, undefined]);
    expect(notificationService.getNotifications.calls.mostRecent().args)
      .toEqual(['notifications', 100, 'cur2', undefined, undefined, undefined, undefined]);
    expect(component.lightboxItem()?.id).toBe('d2');
    expect(component.hasMore).toBeFalse();
  });

  it('nextLightbox na borda sem próxima página não chama o serviço', () => {
    component.all = [detection('d1', 1000)];
    component.hasMore = false;
    (component as any).nextCursor = null;
    component.openLightbox(0);

    expect(component.hasNextLightbox()).toBeFalse();

    component.nextLightbox();

    expect(notificationService.getNotifications).not.toHaveBeenCalled();
    expect(component.lightboxItem()?.id).toBe('d1');
  });

  it('hasNextLightbox permanece true na última detecção quando há próxima página', () => {
    component.all = [detection('d1', 2000), detection('d2', 1000)];
    (component as any).nextCursor = 'cur1';
    component.hasMore = true;
    component.openLightbox(1);

    expect(component.hasNextLightbox()).toBeTrue();

    component.hasMore = false;
    expect(component.hasNextLightbox()).toBeFalse();
  });

  it('prevLightbox no índice 0 não chama o serviço', () => {
    component.all = [detection('d1', 2000), detection('d2', 1000)];
    (component as any).nextCursor = 'cur1';
    component.hasMore = true;
    component.openLightbox(0);

    component.prevLightbox();

    expect(notificationService.getNotifications).not.toHaveBeenCalled();
    expect(component.lightboxIndex).toBe(0);
  });

  it('nextLightbox mantém a detecção atual quando o WebSocket insere no topo durante o carregamento', () => {
    const pending = new Subject<NotificationPage>();
    component.all = [detection('d1', 3000), detection('d2', 2000)];
    (component as any).nextCursor = 'cur1';
    component.hasMore = true;
    notificationService.getNotifications.and.returnValue(pending);
    component.openLightbox(1);

    component.nextLightbox();
    component.all.unshift(detection('d0', 4000));
    pending.next(page([detection('d3', 1000)], 'cur2', false));

    expect(component.lightboxItem()?.id).toBe('d3');
  });

  it('openLightboxForNotification no meio da lista mostra o botão anterior mesmo com inserções em tempo real', () => {
    component.all = [
      detection('d1', 5000),
      summary('log1', 4500),
      detection('d2', 4000),
      detection('d3', 3000),
      detection('d4', 2000)
    ];
    const middle = component.all[3];

    component.openLightboxForNotification(middle);

    expect(component.lightboxItem()?.id).toBe('d3');
    expect(component.lightboxIndex).toBe(2);
    expect(component.hasPrevLightbox()).toBeTrue();
    expect(component.hasNextLightbox()).toBeTrue();

    // Novas notificações chegam pelo WebSocket e a galeria aberta não se desloca.
    component.all.unshift(detection('live1', 6000));
    expect(component.lightboxItem()?.id).toBe('d3');
    expect(component.hasPrevLightbox()).toBeTrue();

    component.prevLightbox();
    expect(component.lightboxItem()?.id).toBe('d2');
    component.prevLightbox();
    expect(component.lightboxItem()?.id).toBe('d1');
    expect(component.hasPrevLightbox()).toBeFalse();
  });

  it('lightbox mantém item e botão anterior mesmo quando a lista é recarregada em segundo plano', () => {
    component.all = [detection('d1', 4000), detection('d2', 3000), detection('d3', 2000)];
    component.openLightboxForNotification(component.all[1]);

    expect(component.hasPrevLightbox()).toBeTrue();
    component.all = [detection('other1', 9000)];

    expect(component.lightboxItem()?.id).toBe('d2');
    expect(component.hasPrevLightbox()).toBeTrue();
    expect(component.hasNextLightbox()).toBeTrue();
    component.prevLightbox();
    expect(component.lightboxItem()?.id).toBe('d1');
    component.nextLightbox();
    expect(component.lightboxItem()?.id).toBe('d2');
    component.nextLightbox();
    expect(component.lightboxItem()?.id).toBe('d3');
  });

  it('nextLightbox com paginação adiciona as novas detecções à galeria aberta', () => {
    component.all = [detection('d1', 3000), detection('d2', 2000)];
    (component as any).nextCursor = 'cur1';
    component.hasMore = true;
    notificationService.getNotifications.and.returnValue(
      of(page([summary('log1', 1500), detection('d3', 1000)], 'cur2', false)));
    component.openLightbox(1);

    component.nextLightbox();

    expect(component.lightboxItem()?.id).toBe('d3');
    expect(component.hasPrevLightbox()).toBeTrue();
    expect(component.hasNextLightbox()).toBeFalse();
    component.prevLightbox();
    expect(component.lightboxItem()?.id).toBe('d2');
  });

  it('spinner do lightbox aparece na abertura e em cada transição até o carregamento da mídia', () => {
    component.all = [detection('d1', 3000), detection('d2', 2000)];
    component.openLightboxForNotification(component.all[1]);

    expect(component.isLightboxMediaLoading()).toBeTrue();

    component.onLightboxMediaLoaded('d2');
    expect(component.isLightboxMediaLoading()).toBeFalse();

    component.prevLightbox();
    expect(component.lightboxItem()?.id).toBe('d1');
    expect(component.isLightboxMediaLoading()).toBeTrue();

    component.onLightboxMediaLoaded('d1');
    expect(component.isLightboxMediaLoading()).toBeFalse();

    component.nextLightbox();
    expect(component.isLightboxMediaLoading()).toBeTrue();
    // erro de carregamento também encerra o spinner
    component.onLightboxMediaLoaded('d2');
    expect(component.isLightboxMediaLoading()).toBeFalse();
  });
});
