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

  function playerStub(media: string, paused: boolean): any {
    return { media, video: { paused } };
  }

  it('playerFor prioriza o player expandido quando a stream esta expandida', () => {
    const component = createComponent();
    const tile = playerStub('video', false);
    const expanded = playerStub('video,audio', false);
    component.streams = [{ name: 'cam1', url: 'rtsp://go2rtc/cam1' }];
    component.players = [tile];
    component.expanded = { name: 'cam1', url: 'rtsp://go2rtc/cam1' };
    component.expandedPlayer = expanded;

    expect(component.playerFor('cam1')).toBe(expanded);

    component.expanded = null;
    component.expandedPlayer = null;
    expect(component.playerFor('cam1')).toBe(tile);
  });

  it('playerFor nao interfere nas demais streams da wall', () => {
    const component = createComponent();
    const first = playerStub('video', false);
    const second = playerStub('video', false);
    const expanded = playerStub('video,audio', false);
    component.streams = [{ name: 'cam1', url: 'rtsp://go2rtc/cam1' }, { name: 'cam2', url: 'rtsp://go2rtc/cam2' }];
    component.players = [first, second];
    component.expanded = { name: 'cam1', url: 'rtsp://go2rtc/cam1' };
    component.expandedPlayer = expanded;

    expect(component.playerFor('cam1')).toBe(expanded);
    expect(component.playerFor('cam2')).toBe(second);
  });

  it('isPaused consulta o player expandido e nao o da tile', () => {
    const component = createComponent();
    const tile = playerStub('video', false);
    const expanded = playerStub('video,audio', true);
    component.streams = [{ name: 'cam1', url: 'rtsp://go2rtc/cam1' }];
    component.players = [tile];
    component.expanded = { name: 'cam1', url: 'rtsp://go2rtc/cam1' };
    component.expandedPlayer = expanded;

    expect(component.isPaused('cam1')).toBeTrue();

    expanded.video.paused = false;
    tile.video.paused = true;
    expect(component.isPaused('cam1')).toBeFalse();
  });
});
