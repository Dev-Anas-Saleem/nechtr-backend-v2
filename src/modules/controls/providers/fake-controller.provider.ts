import {
  ControllerProviderError,
  type ChannelState,
  type ClaimedDevice,
  type ClaimRequest,
  type ControllerProvider,
  type DeviceProgram,
  type DeviceStatus,
} from './controller-provider.js';

interface FakeDevice {
  online: boolean;
  channels: Map<number, ChannelState>;
  program: DeviceProgram | null;
  lastSeenAt: Date;
}

const DEFAULT_CHANNELS = 4;

/**
 * A pretend maker's cloud for development and tests (never in production), so the whole flow
 * works before a controller brand is chosen:
 *
 * - serial numbers start with FAKE- ("FAKE-6CH-0001" has 6 channels, else 4), any other is not
 *   found; one with OFFLINE in it never answers
 * - any 6-digit pairing code works except 000000
 *
 * Device state lives in this process. The API and worker are separate processes outside tests,
 * so the worker's view is what counts; tests run both in one process and can flip a device
 * offline with `FakeControllerProvider.setOnline`.
 */
export class FakeControllerProvider implements ControllerProvider {
  static readonly devices = new Map<string, FakeDevice>();

  readonly id = 'fake';

  readonly label = 'Demo controller (development only)';

  /** Tests: make a device stop (or start) answering. */
  static setOnline(externalId: string, online: boolean): void {
    FakeControllerProvider.device(externalId).online = online;
  }

  /** Tests: what the device was last told to run. */
  static programOf(externalId: string): DeviceProgram | null {
    return FakeControllerProvider.devices.get(externalId)?.program ?? null;
  }

  private static device(externalId: string): FakeDevice {
    let device = FakeControllerProvider.devices.get(externalId);

    if (!device) {
      const serial = externalId.replace(/^fake-/, '').toUpperCase();
      const count = Number(/-(\d{1,2})CH-/.exec(serial)?.[1] ?? DEFAULT_CHANNELS);

      device = {
        online: !serial.includes('OFFLINE'),
        channels: new Map(
          Array.from({ length: count }, (_, i) => [i + 1, { channel: i + 1, on: false, level: 0 }]),
        ),
        program: null,
        lastSeenAt: new Date(),
      };
      FakeControllerProvider.devices.set(externalId, device);
    }

    return device;
  }

  claim(request: ClaimRequest): Promise<ClaimedDevice> {
    const serial = request.serialNumber.trim().toUpperCase();

    if (!serial.startsWith('FAKE-')) {
      return Promise.reject(
        new ControllerProviderError(
          'device_not_found',
          'No controller with that serial number (demo serials start with FAKE-)',
        ),
      );
    }

    if (request.pairingCode === '000000') {
      return Promise.reject(
        new ControllerProviderError('invalid_pairing', 'The pairing code is wrong'),
      );
    }

    const externalId = `fake-${serial.toLowerCase()}`;
    const device = FakeControllerProvider.device(externalId);

    return Promise.resolve({
      externalId,
      model: 'Demo Hub',
      firmware: '1.0.0',
      timezone: null,
      channels: [...device.channels.keys()].map((channel) => ({
        channel,
        name: null,
        dimmable: true,
      })),
    });
  }

  release(): Promise<void> {
    return Promise.resolve();
  }

  status(externalId: string): Promise<DeviceStatus> {
    const device = FakeControllerProvider.device(externalId);

    if (device.online) {
      device.lastSeenAt = new Date();
    }

    return Promise.resolve(this.snapshot(device));
  }

  setChannels(externalId: string, changes: ChannelState[]): Promise<DeviceStatus> {
    const device = this.reachable(externalId);

    for (const change of changes) {
      if (!device.channels.has(change.channel)) {
        return Promise.reject(
          new ControllerProviderError(
            'provider_error',
            `No channel ${change.channel} on this device`,
            false,
          ),
        );
      }

      device.channels.set(change.channel, {
        channel: change.channel,
        on: change.on,
        level: change.level ?? (change.on ? 100 : 0),
      });
    }

    return Promise.resolve(this.snapshot(device));
  }

  pushProgram(externalId: string, program: DeviceProgram): Promise<void> {
    this.reachable(externalId).program = program;

    return Promise.resolve();
  }

  private reachable(externalId: string): FakeDevice {
    const device = FakeControllerProvider.device(externalId);

    if (!device.online) {
      throw new ControllerProviderError('device_offline', 'The controller did not answer');
    }

    device.lastSeenAt = new Date();

    return device;
  }

  private snapshot(device: FakeDevice): DeviceStatus {
    return {
      online: device.online,
      lastSeenAt: device.lastSeenAt,
      firmware: '1.0.0',
      channels: [...device.channels.values()].map((state) => ({ ...state })),
    };
  }
}
