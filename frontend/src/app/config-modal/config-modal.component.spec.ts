import { ComponentFixture, TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { ConfigModalComponent } from './config-modal.component';
import { ConfigService } from '../services/config.service';
import { ModulesService } from '../services/modules.service';

describe('ConfigModalComponent', () => {
  let component: ConfigModalComponent;
  let fixture: ComponentFixture<ConfigModalComponent>;
  let configService: jasmine.SpyObj<ConfigService>;
  let modulesService: jasmine.SpyObj<ModulesService>;

  beforeEach(async () => {
    configService = jasmine.createSpyObj('ConfigService', [
      'getConfig', 'saveConfig', 'restartModule', 'getGlobalEnv', 'saveGlobalEnv',
      'getGo2RtcStreams', 'saveGo2RtcStream', 'removeGo2RtcStream', 'restartGo2Rtc',
      'getRabbitMqQueues', 'getRabbitMqMessages', 'sendRabbitMqMessage',
      'removeRabbitMqMessages', 'restartRabbitMq', 'getElasticsearchHealth',
      'getElasticsearchIndices', 'getElasticsearchConfig', 'saveElasticsearchConfig',
      'restartElasticsearch'
    ]);
    modulesService = jasmine.createSpyObj('ModulesService', ['getModules']);
    modulesService.getModules.and.returnValue(of({ modules: [] }));
    configService.getGo2RtcStreams.and.returnValue(of([
      { name: 'garagem1', url: 'ffmpeg:${GARAGEM1_CAMERA_URL}' }
    ]));
    await TestBed.configureTestingModule({
      imports: [ConfigModalComponent],
      providers: [
        { provide: ConfigService, useValue: configService },
        { provide: ModulesService, useValue: modulesService }
      ]
    }).compileComponents();
    fixture = TestBed.createComponent(ConfigModalComponent);
    component = fixture.componentInstance;
  });

  afterEach(() => {
    fixture.destroy();
  });

  it('renders go2rtc stream urls as plain text without password masking', async () => {
    component.open = true;
    component.selectTab('go2rtc');
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    const inputs = Array.from(fixture.nativeElement.querySelectorAll('input')) as HTMLInputElement[];
    const urlInput = inputs.find(i => i.value === 'ffmpeg:${GARAGEM1_CAMERA_URL}');
    expect(urlInput).toBeTruthy();
    expect(urlInput!.type).toBe('text');
    expect(fixture.nativeElement.querySelectorAll('input[type="password"]').length).toBe(0);
    expect(fixture.nativeElement.querySelector('.env-eye-btn')).toBeNull();
  });

  it('saves go2rtc streams with literal values', () => {
    configService.saveGo2RtcStream.and.returnValue(of({}));
    component.open = true;
    component.selectTab('go2rtc');
    fixture.detectChanges();

    component.saveGo2Rtc();

    expect(configService.saveGo2RtcStream).toHaveBeenCalledWith('garagem1', 'ffmpeg:${GARAGEM1_CAMERA_URL}');
  });
});
