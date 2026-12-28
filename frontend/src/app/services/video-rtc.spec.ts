import { VideoRTC } from '../../assets/video-rtc';

describe('VideoRTC', () => {
  function createPlayer(video: any, extra: any = {}): any {
    const player = Object.create(VideoRTC.prototype);
    player.video = video;
    Object.assign(player, extra);
    return player;
  }

  function errorNamed(name: string): Error {
    const err = new Error(name);
    err.name = name;
    return err;
  }

  function flush(): Promise<void> {
    return new Promise<void>(resolve => setTimeout(resolve, 0));
  }

  function streamStub(withAudio: boolean): any {
    return {
      getVideoTracks: () => [{}],
      getAudioTracks: () => (withAudio ? [{}] : [])
    };
  }

  function pcStub(sdp: string): any {
    return { remoteDescription: { sdp }, close: jasmine.createSpy('close') };
  }

  describe('play', () => {
    it('nao silencia o audio quando o play e interrompido pela troca de fonte (AbortError)', async () => {
      let calls = 0;
      const video: any = {
        muted: false,
        play: () => {
          calls++;
          return Promise.reject(errorNamed('AbortError'));
        }
      };
      const player = createPlayer(video);

      player.play();
      await flush();

      expect(video.muted).toBeFalse();
      expect(calls).toBe(1);
    });

    it('silencia e tenta de novo quando o autoplay e bloqueado (NotAllowedError)', async () => {
      let calls = 0;
      const video: any = {
        muted: false,
        play: () => {
          calls++;
          return calls === 1 ? Promise.reject(errorNamed('NotAllowedError')) : Promise.resolve();
        }
      };
      const player = createPlayer(video);

      player.play();
      await flush();

      expect(video.muted).toBeTrue();
      expect(calls).toBe(2);
    });

    it('silencia e tenta de novo quando o autoplay e bloqueado (SecurityError)', async () => {
      let calls = 0;
      const video: any = {
        muted: false,
        play: () => {
          calls++;
          return calls === 1 ? Promise.reject(errorNamed('SecurityError')) : Promise.resolve();
        }
      };
      const player = createPlayer(video, { autoMuted: false });

      player.play();
      await flush();

      expect(video.muted).toBeTrue();
      expect(player.autoMuted).toBeTrue();
      expect(calls).toBe(2);
    });

    it('nao marca como mudo de autoplay quando o mudo veio do usuario', async () => {
      const video: any = {
        muted: true,
        play: () => Promise.reject(errorNamed('NotAllowedError'))
      };
      const player = createPlayer(video, { autoMuted: false });

      player.play();
      await flush();

      expect(video.muted).toBeTrue();
      expect(player.autoMuted).toBeFalse();
    });
  });

  describe('volumechange', () => {
    beforeAll(() => {
      if (!customElements.get('video-rtc')) {
        customElements.define('video-rtc', VideoRTC);
      }
    });

    it('repassa as mudancas de mudo do video para o elemento hospedeiro', async () => {
      const el: any = document.createElement('video-rtc');
      document.body.appendChild(el);
      try {
        const seen: boolean[] = [];
        el.addEventListener('volumechange', () => seen.push(el.video.muted));

        el.video.muted = true;
        await flush();
        el.video.muted = false;
        await flush();

        expect(seen.length).toBeGreaterThan(0);
        expect(seen[seen.length - 1]).toBeFalse();
      } finally {
        el.video.srcObject = null;
        el.remove();
      }
    });

    it('limpa o mudo automatico assim que o video deixa de estar mudo', () => {
      const video: any = { muted: false };
      const player = createPlayer(video, { autoMuted: true, dispatchEvent: jasmine.createSpy('dispatchEvent') });

      player.onvolumechange();

      expect(player.autoMuted).toBeFalse();
      expect(player.dispatchEvent).toHaveBeenCalled();
    });
  });

  describe('onpcvideo', () => {
    it('reativa o audio silenciado pelo bloqueio de autoplay ao receber o stream WebRTC', () => {
      const stream = streamStub(true);
      const video: any = { srcObject: null, muted: true };
      const player = createPlayer(video, {
        autoMuted: true,
        pc: pcStub(''),
        ws: null,
        media: 'video,audio',
        mseCodecs: '',
        play: jasmine.createSpy('play')
      });
      const incoming: any = { srcObject: stream };

      player.onpcvideo(incoming);

      expect(video.srcObject).toBe(stream);
      expect(video.muted).toBeFalse();
      expect(player.autoMuted).toBeFalse();
      expect(player.play).toHaveBeenCalled();
    });

    it('nao desfaz o mudo escolhido pelo usuario quando o WebRTC reconecta', () => {
      const stream = streamStub(true);
      const video: any = { srcObject: null, muted: true };
      const player = createPlayer(video, {
        autoMuted: false,
        pc: pcStub(''),
        ws: null,
        media: 'video,audio',
        mseCodecs: '',
        play: jasmine.createSpy('play')
      });

      player.onpcvideo({ srcObject: stream });

      expect(video.srcObject).toBe(stream);
      expect(video.muted).toBeTrue();
      expect(player.play).toHaveBeenCalled();
    });

    it('mantem mudo o player de tile (media sem audio)', () => {
      const stream = streamStub(false);
      const video: any = { srcObject: null, muted: true };
      const player = createPlayer(video, {
        pc: pcStub(''),
        ws: null,
        media: 'video',
        mseCodecs: '',
        play: jasmine.createSpy('play')
      });
      const incoming: any = { srcObject: stream };

      player.onpcvideo(incoming);

      expect(video.srcObject).toBe(stream);
      expect(video.muted).toBeTrue();
    });

    it('prefere o MSE quando o stream MSE traz flac (PCMA transcodificado)', () => {
      const stream = streamStub(false);
      const video: any = { srcObject: null, muted: false };
      const pc = pcStub('');
      const player = createPlayer(video, {
        pc,
        ws: null,
        media: 'video,audio',
        mseCodecs: 'avc1.640029,flac',
        play: jasmine.createSpy('play')
      });

      player.onpcvideo({ srcObject: stream });

      expect(pc.close).toHaveBeenCalled();
      expect(video.srcObject).toBeNull();
      expect(player.play).not.toHaveBeenCalled();
    });

    it('sem flac o mesmo stream continua preferindo WebRTC', () => {
      const stream = streamStub(false);
      const video: any = { srcObject: null, muted: false };
      const pc = pcStub('');
      const player = createPlayer(video, {
        pc,
        ws: null,
        media: 'video,audio',
        mseCodecs: 'avc1.640029',
        play: jasmine.createSpy('play')
      });

      player.onpcvideo({ srcObject: stream });

      expect(pc.close).not.toHaveBeenCalled();
      expect(video.srcObject).toBe(stream);
      expect(player.play).toHaveBeenCalled();
    });
  });

  describe('reconexao apos oferta WebRTC rejeitada (Firefox)', () => {
    it('limpa o peer connection fechado quando o go2rtc rejeita webrtc/offer', () => {
      const orig = (window as any).RTCPeerConnection;
      const close = jasmine.createSpy('close');
      (window as any).RTCPeerConnection = class {
        connectionState = 'closed';
        addEventListener() {}
        addTransceiver() {}
        createOffer() { return Promise.resolve({ sdp: 'v=0' }); }
        setLocalDescription() { return Promise.resolve(); }
        close = close;
      };
      const player = createPlayer(document.createElement('video'), {
        mode: 'webrtc,mse',
        media: 'video',
        wsState: WebSocket.OPEN,
        pcState: WebSocket.CONNECTING,
        ws: { close: jasmine.createSpy('wsClose') },
        send: jasmine.createSpy('send'),
        onmessage: {},
        mseCodecs: 'avc1.640028'
      });
      try {
        player.onwebrtc();
        expect(player.pc).not.toBeNull();

        player.onmessage['webrtc']({ type: 'error', value: 'webrtc/offer: streams: codecs not matched' });

        expect(close).toHaveBeenCalled();
        expect(player.pc).toBeNull();
        expect(player.pcState).toBe(WebSocket.CLOSED);
      } finally {
        (window as any).RTCPeerConnection = orig;
      }
    });

    it('restart reconecta o WebSocket quando o unico PC remanescente esta fechado', () => {
      const pc: any = { connectionState: 'closed' };
      const player = createPlayer(document.createElement('video'), {
        pc,
        ws: null,
        wsState: WebSocket.CLOSED,
        pcState: WebSocket.CLOSED,
        onconnect: jasmine.createSpy('onconnect'),
        play: jasmine.createSpy('play')
      });

      player.restart();

      expect(player.pc).toBeNull();
      expect(player.onconnect).toHaveBeenCalled();
      expect(player.play).toHaveBeenCalled();
    });
  });
});
