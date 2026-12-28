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

  const SOUND_ICON = '<path d="M15.54 8.46a5 5 0 0 1 0 7.07"></path>';
  const MUTED_ICON = '<line x1="23" y1="9" x2="17" y2="15"></line>';

  function expandedPlayerStub(muted: boolean): any {
    const el: any = document.createElement('div');
    el.video = { muted };
    return el;
  }

  function muteButton(component: any, player: any): HTMLButtonElement {
    const controls = component.buildExpandedControls('cam1', player);
    return controls.querySelectorAll('button')[1] as HTMLButtonElement;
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

  describe('botao de mute do player expandido', () => {
    it('reflete o estado real do video ao abrir o player', () => {
      const component = createComponent();
      const unmutedBtn = muteButton(component, expandedPlayerStub(false));
      const mutedBtn = muteButton(component, expandedPlayerStub(true));

      expect(unmutedBtn.title).toBe('Mudo');
      expect(unmutedBtn.innerHTML).toContain(SOUND_ICON);
      expect(mutedBtn.title).toBe('Com som');
      expect(mutedBtn.innerHTML).toContain(MUTED_ICON);
    });

    it('alterna entre mudo e som a cada clique', () => {
      const component = createComponent();
      const player = expandedPlayerStub(false);
      const btn = muteButton(component, player);

      btn.click();
      expect(player.video.muted).toBeTrue();
      expect(btn.title).toBe('Com som');
      expect(btn.innerHTML).toContain(MUTED_ICON);

      btn.click();
      expect(player.video.muted).toBeFalse();
      expect(btn.title).toBe('Mudo');
      expect(btn.innerHTML).toContain(SOUND_ICON);
    });

    it('acompanha o mudo alterado pelo player em uma reconexao', () => {
      const component = createComponent();
      const player = expandedPlayerStub(false);
      const btn = muteButton(component, player);

      btn.click();
      expect(player.video.muted).toBeTrue();

      player.video.muted = false;
      player.dispatchEvent(new Event('volumechange'));
      expect(btn.title).toBe('Mudo');
      expect(btn.innerHTML).toContain(SOUND_ICON);

      player.video.muted = true;
      player.dispatchEvent(new Event('volumechange'));
      expect(btn.title).toBe('Com som');
      expect(btn.innerHTML).toContain(MUTED_ICON);
    });

    it('nao propaga o clique para o player expandido', () => {
      const component = createComponent();
      const player = expandedPlayerStub(false);
      const controls = component.buildExpandedControls('cam1', player);
      const wrapper = document.createElement('div');
      wrapper.appendChild(controls);
      let clicks = 0;
      wrapper.addEventListener('click', () => clicks++);

      (controls.querySelectorAll('button')[1] as HTMLButtonElement).click();

      expect(clicks).toBe(0);
      expect(player.video.muted).toBeTrue();
    });

    it('responde ao pointerdown (primeiro clique nao e engolido pela animacao)', () => {
      const component = createComponent();
      const player = expandedPlayerStub(false);
      const btn = muteButton(component, player);

      btn.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      expect(player.video.muted).toBeTrue();
      expect(btn.title).toBe('Com som');
    });

    it('nao executa a acao duas vezes quando pointerdown e seguido de click', () => {
      const component = createComponent();
      const player = expandedPlayerStub(false);
      const btn = muteButton(component, player);

      btn.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      btn.click();

      // mute toggled exactly once: false -> true
      expect(player.video.muted).toBeTrue();
    });

    it('nao executa duas vezes se o navegador cancelar o ponteiro antes do click (PWA iOS)', () => {
      const component = createComponent();
      const player = expandedPlayerStub(false);
      const btn = muteButton(component, player);

      btn.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      btn.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true }));
      btn.click();

      // WebKit standalone pode cancelar o pointer e ainda entregar o click;
      // o mute nao pode alternar duas vezes (false -> true -> false).
      expect(player.video.muted).toBeTrue();
      expect(btn.title).toBe('Com som');
    });

    it('nao duplica a acao se pointerdown e click usarem epochs de timestamp diferentes', () => {
      const component = createComponent();
      const player = expandedPlayerStub(false);
      const btn = muteButton(component, player);

      btn.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      const click = new MouseEvent('click', { bubbles: true });
      Object.defineProperty(click, 'timeStamp', { value: 9_000_000 });
      btn.dispatchEvent(click);

      // Alguns navegadores mobile reportam timeStamps de pointer e click em
      // bases distintas; a dedupe nao pode depender dessa comparacao.
      expect(player.video.muted).toBeTrue();
      expect(btn.title).toBe('Com som');
    });
  });

  it('mantem o player fora da barra de controles no expandido', () => {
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

    // O <video> vive apenas na zona superior; a barra de botoes é um filho
    // direto do overlay, fora da zona. No Android Chrome a camada nativa do
    // video nao pode, assim, cobrir os botoes.
    expect(zone).not.toBeNull();
    expect(controls).not.toBeNull();
    expect(zone!.querySelector('video-rtc')).not.toBeNull();
    expect(controls!.parentElement).toBe(overlay);
    expect(zone!.contains(controls)).toBeFalse();
  });

  it('controles expandidos agem no player expandido mesmo com o estado ja limpo', () => {
    const component = createComponent();
    const tile = expandedPlayerStub(false);
    tile.video.paused = false;
    tile.play = jasmine.createSpy('tile.play');
    tile.pause = jasmine.createSpy('tile.pause');
    const expanded = expandedPlayerStub(false);
    expanded.video.paused = true;
    expanded.play = jasmine.createSpy('expanded.play');
    expanded.pause = jasmine.createSpy('expanded.pause');
    component.players = [tile];
    component.expanded = null;
    component.expandedPlayer = expanded;

    const controls = component.buildExpandedControls('cam1', expanded);
    (controls.querySelectorAll('button')[0] as HTMLButtonElement)
      .dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));

    // A acao pertence a instancia expandida; playerFor() cairia na tile.
    expect(expanded.play).toHaveBeenCalled();
    expect(tile.play).not.toHaveBeenCalled();
  });

  it('nao fecha o expandido quando o clique no backdrop e o rastro de um toque no botao', () => {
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
    const btn = overlay.querySelector('.expanded-controls button') as HTMLButtonElement;
    btn.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    (overlay.querySelector('.expanded-backdrop') as HTMLElement)
      .dispatchEvent(new MouseEvent('click', { bubbles: true }));

    expect(component.expanded).not.toBeNull();
    expect(overlay.parentElement).toBe(host);
  });

  describe('deteccao de stream congelada', () => {
    it('nao marca cena parada como offline quando o relogio do video avanca (Firefox/Chrome)', () => {
      const component = createComponent();
      const player: any = {
        video: { videoWidth: 1920, readyState: 3, paused: false, currentTime: 0 }
      };

      for (let i = 1; i <= 5; i++) {
        player.video.currentTime = i;
        component.checkPlayerFrozen('cam1', player);
      }

      expect(component.isOffline('cam1')).toBeFalse();
      expect(component.frameStates.get('cam1').stalled).toBe(0);
    });

    it('marca offline quando o relogio do video para por frozenSeconds e limpa ao voltar', () => {
      const component = createComponent();
      const player: any = {
        video: { videoWidth: 1920, readyState: 3, paused: false, currentTime: 10 }
      };

      for (let i = 0; i < 2; i++) component.checkPlayerFrozen('cam1', player);
      expect(component.isOffline('cam1')).toBeFalse();

      for (let i = 0; i < 3; i++) component.checkPlayerFrozen('cam1', player);
      expect(component.isOffline('cam1')).toBeTrue();

      player.video.currentTime = 11;
      component.checkPlayerFrozen('cam1', player);
      expect(component.isOffline('cam1')).toBeFalse();
    });

    it('nao marca offline quando o usuario pausou o player', () => {
      const component = createComponent();
      const player: any = {
        video: { videoWidth: 1920, readyState: 3, paused: true, currentTime: 10 }
      };

      for (let i = 0; i < 5; i++) component.checkPlayerFrozen('cam1', player);

      expect(component.isOffline('cam1')).toBeFalse();
      expect(component.frameStates.has('cam1')).toBeFalse();
    });
  });
});
