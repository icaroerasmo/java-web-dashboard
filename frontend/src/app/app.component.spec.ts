import { AppComponent } from './app.component';

describe('AppComponent', () => {
  function createComponent(): any {
    return new AppComponent(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      'browser'
    );
  }

  it('expandido nao cria barra de controles e mantem o player na zona de video', () => {
    const component = createComponent();
    const host = document.createElement('div');
    const tile = document.createElement('div');
    const rect = () => ({ left: 0, top: 0, width: 800, height: 600 }) as DOMRect;
    host.getBoundingClientRect = rect;
    tile.getBoundingClientRect = rect;
    component.cameraWall = { nativeElement: host };
    component.streams = [{ name: 'cam1', url: 'rtsp://go2rtc/cam1' }];
    component.computeFlipTransform = () => 'translate(0, 0) scale(1)';

    component.openStream(
      component.streams[0],
      { currentTarget: tile } as unknown as Event
    );

    const overlay = component.expandedOverlay as HTMLElement;
    const zone = overlay.querySelector('.expanded-video-zone');
    const controls = overlay.querySelector('.expanded-controls');

    // Os botoes de controle foram removidos; o player vive na zona de video e
    // nao existe mais a barra de controles.
    expect(zone).not.toBeNull();
    expect(zone!.querySelector('video-rtc')).not.toBeNull();
    expect(controls).toBeNull();
  });
});
