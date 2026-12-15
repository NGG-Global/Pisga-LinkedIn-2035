import { useState, type ChangeEvent } from 'react';
import { copy, extraCopy } from '../content';
import { isAcceptablePhoto, PHOTO_TARGET_CHARS } from '../services/validation';
import { Avatar, initialOf } from './Avatar';
import { CameraIcon, UploadIcon } from './icons';

type Mode = 'letter' | 'upload' | 'camera';

/** Longest side and JPEG quality, tried in order until the result is small enough. */
const SHRINK_STEPS: Array<[number, number]> = [
  [480, 0.85],
  [480, 0.7],
  [400, 0.7],
  [320, 0.7],
  [320, 0.55],
];

/**
 * Downscales on the device before anything else. Re-encoding through a canvas
 * also drops EXIF metadata (location, device). The result is a JPEG of at most
 * about 80 KB, or null when the file cannot be read as an image.
 */
export function shrinkImage(file: File): Promise<string | null> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onerror = () => resolve(null);
    reader.onload = () => {
      const image = new Image();
      image.onerror = () => resolve(null);
      image.onload = () => {
        if (!image.width || !image.height) return resolve(null);
        for (const [side, quality] of SHRINK_STEPS) {
          const scale = Math.min(1, side / Math.max(image.width, image.height));
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(image.width * scale));
          canvas.height = Math.max(1, Math.round(image.height * scale));
          const context = canvas.getContext('2d');
          if (!context) return resolve(null);
          // JPEG has no transparency: paint a neutral background first.
          context.fillStyle = '#0B1840';
          context.fillRect(0, 0, canvas.width, canvas.height);
          context.drawImage(image, 0, 0, canvas.width, canvas.height);
          const url = canvas.toDataURL('image/jpeg', quality);
          if (url.length <= PHOTO_TARGET_CHARS && isAcceptablePhoto(url)) return resolve(url);
        }
        resolve(null);
      };
      image.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

interface PhotoPickerProps {
  name: string;
  photo: string | null;
  onChange(photo: string | null): void;
}

/** Optional profile photo (feature flag `features.photo`, decision D1). */
export function PhotoPicker({ name, photo, onChange }: PhotoPickerProps) {
  const [mode, setMode] = useState<Mode>('letter');
  const [failed, setFailed] = useState(false);

  const pick = (next: Mode) => async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setFailed(true);
      return;
    }
    const url = await shrinkImage(file);
    if (!url) {
      setFailed(true);
      return;
    }
    setFailed(false);
    setMode(next);
    onChange(url);
  };

  const useLetter = () => {
    setFailed(false);
    setMode('letter');
    onChange(null);
  };

  const status = failed ? copy.photo.error : photo ? copy.photo.statusPhoto : copy.photo.statusLetter;
  return (
    <section className="p-rise p-d3 pz-photo" aria-labelledby="photo-title">
      <div className="pz-photo__head">
        <Avatar name={name} size={64} photo={photo} photoAlt={copy.photo.previewAlt} className="pz-photo__preview" />
        <div>
          <h2 id="photo-title" className="pz-photo__title">
            {copy.photo.title}
          </h2>
          <span className="pz-photo__hint">{copy.photo.hint}</span>
        </div>
      </div>
      <div role="group" aria-label={extraCopy.photo.groupLabel} className="pz-photo__tiles">
        <label className={`p-btn p-filebtn pz-photo__tile ${mode === 'upload' && photo ? 'is-selected' : ''}`.trim()}>
          <input type="file" accept="image/*" onChange={pick('upload')} />
          <UploadIcon size={22} />
          {copy.photo.upload}
        </label>
        <label className={`p-btn p-filebtn pz-photo__tile ${mode === 'camera' && photo ? 'is-selected' : ''}`.trim()}>
          <input type="file" accept="image/*" capture="user" onChange={pick('camera')} />
          <CameraIcon size={22} />
          {copy.photo.camera}
        </label>
        <button
          type="button"
          className={`p-btn pz-photo__tile ${photo ? '' : 'is-selected'}`.trim()}
          aria-pressed={!photo}
          onClick={useLetter}
        >
          <span className="pz-photo__letter" aria-hidden="true">
            {initialOf(name)}
          </span>
          {copy.photo.letter}
        </button>
      </div>
      <p role="status" className={`pz-photo__status ${failed ? 'pz-photo__status--error' : ''}`.trim()}>
        {status}
      </p>
    </section>
  );
}
