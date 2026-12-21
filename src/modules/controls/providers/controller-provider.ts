import type { ScheduleTrigger } from '../../../database/schema/index.js';

/** What the installer reads off the controller (or its box) to link it. */
export interface ClaimRequest {
  serialNumber: string;
  pairingCode: string;
}

/** One switched output as the device describes it. */
export interface DeviceChannel {
  channel: number;
  name: string | null;
  dimmable: boolean;
}

export interface ClaimedDevice {
  /** The device's id in the provider's cloud; every later call uses it. */
  externalId: string;
  model: string | null;
  firmware: string | null;
  /** The device's own clock zone, when it reports one. */
  timezone: string | null;
  channels: DeviceChannel[];
}

export interface ChannelState {
  channel: number;
  on: boolean;
  /** 0 to 100 for a dimmable channel, else null. */
  level: number | null;
}

export interface DeviceStatus {
  online: boolean;
  lastSeenAt: Date | null;
  firmware: string | null;
  channels: ChannelState[];
}

export interface DeviceTrigger {
  trigger: ScheduleTrigger;
  /** "HH:MM" in the device's time zone, for `time`. */
  time: string | null;
  offsetMinutes: number;
}

/** One schedule in the shape every adapter maps to its maker's format. */
export interface DeviceSchedule {
  id: string;
  name: string;
  /** 0 = Sunday to 6 = Saturday. */
  days: number[];
  on: DeviceTrigger;
  off: DeviceTrigger;
  level: number;
  channels: number[];
}

/** Everything a controller needs to run on its own: the whole program replaces the last one. */
export interface DeviceProgram {
  timezone: string;
  /** For sunset and sunrise; null when the property has no coordinates. */
  location: { latitude: number; longitude: number } | null;
  schedules: DeviceSchedule[];
}

/**
 * Why a provider call failed, in words the API and the job runner share:
 * - device_not_found: no device with that serial number in the provider's cloud
 * - invalid_pairing: the pairing code is wrong, or the device is claimed elsewhere
 * - device_offline: the device did not answer (it may later)
 * - provider_error: the provider's cloud failed or refused (retryable says whether to try again)
 */
export type ControllerErrorCode =
  'device_not_found' | 'invalid_pairing' | 'device_offline' | 'provider_error';

export class ControllerProviderError extends Error {
  constructor(
    readonly code: ControllerErrorCode,
    message: string,
    readonly retryable = code === 'device_offline' || code === 'provider_error',
  ) {
    super(message);
    this.name = 'ControllerProviderError';
  }
}

/**
 * The adapter for one maker's cloud (Pollinator, a lighting brand). Each call is one HTTP round
 * trip at most; nothing here waits for a person. Adapters never see Nechtr's ids except schedule
 * ids, which they may use to keep the device's schedules stable across pushes.
 */
export interface ControllerProvider {
  /** Stored on the controller ("fake", "pollinator"); lowercase letters, digits, underscores. */
  readonly id: string;
  /** Shown to the installer when picking the brand. */
  readonly label: string;
  claim(request: ClaimRequest, signal?: AbortSignal): Promise<ClaimedDevice>;
  /** Gives the device back (the client moved, or the hardware was replaced). */
  release(externalId: string, signal?: AbortSignal): Promise<void>;
  status(externalId: string, signal?: AbortSignal): Promise<DeviceStatus>;
  /** Switches or dims some channels and returns the state after. */
  setChannels(
    externalId: string,
    changes: ChannelState[],
    signal?: AbortSignal,
  ): Promise<DeviceStatus>;
  pushProgram(externalId: string, program: DeviceProgram, signal?: AbortSignal): Promise<void>;
}
