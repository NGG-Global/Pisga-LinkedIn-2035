import { useState, type ChangeEvent } from 'react';
import { copy, extraCopy } from '../content';
import { Avatar, initialOf } from './Avatar';
import { CameraIcon, UploadIcon } from './icons';

type Mode = 'letter' | 'upload' | 'camera';

/**
 * Downscales on the device before anything else: longest side 480 px, JPEG
 * quality .85. Re-encoding through a canvas also drops EXIF metadata.
 */
export function shrinkImage(file: File): Promise<string | null> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onerror = () => resolve(null);
    reader.onload = () => {
      const image = new Image();
      image.onerror = () => resolve(null);
      image.onload = () => {
        const scale = Math.min(1, 480 / Math.max(image.width, image.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(image.width * scale);
        canvas.height = Math.round(image.height * scale);
        const context = canvas.getContext('2d');
        if (!context) return resolve(null);
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', 0.85));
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
