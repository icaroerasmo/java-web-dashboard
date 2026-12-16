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
      const player = createPlayer(video);

      player.play();
      await flush();

      expect(video.muted).toBeTrue();
      expect(calls).toBe(2);
    });
  });

  describe('onpcvideo', () => {
    it('reativa o audio ao receber o stream WebRTC em um player com audio', () => {
      const stream = streamStub(true);
      const video: any = { srcObject: null, muted: true };
      const player = createPlayer(video, {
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
});
