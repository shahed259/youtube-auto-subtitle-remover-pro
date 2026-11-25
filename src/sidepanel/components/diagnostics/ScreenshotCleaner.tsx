import { useEffect, useRef, useState, type ChangeEvent, type PointerEvent } from 'react';
import { digestOfBytes } from '@/core/evidence/digest';
import {
  areaBetween,
  fileProblem,
  frameOf,
  IMAGE_TYPES,
  MAX_AREAS,
  sizeProblem,
  uncoveredShare,
  type Area,
  type ImageProblem,
  type Point,
} from '@/core/evidence/redaction';
import { Button, Card } from '@/sidepanel/components/ui';
import { saveBlob } from '@/sidepanel/download';
import { useAppStore } from '@/sidepanel/store/app-store';
import { Choice, FIELD, FILE, Review } from './evidence-ui';

const PROBLEM: Record<ImageProblem, string> = {
  type: 'Choose a PNG, JPEG or WebP picture.',
  'too-large': 'The picture is too large (20 MB at most).',
  unreadable: 'The picture could not be read.',
  dimensions: 'The picture is too small, or larger than 8,000 pixels on a side.',
};
const ZOOM = { '1': 'Fit', '2': '2×', '4': '4×' } as const;
type Zoom = keyof typeof ZOOM;
const WIDTH: Record<Zoom, string> = {
  '1': 'block w-full',
  '2': 'block w-[200%] max-w-none',
  '4': 'block w-[400%] max-w-none',
};
const STATEMENTS = [
  'I looked at the whole picture above, zoomed in.',
  'It shows no name, email, handle, face, ID, title, thumbnail, link or number of mine.',
] as const;

interface Result {
  blob: Blob;
  digest: string;
  bitmap: ImageBitmap;
}

/** Copies the uncovered parts onto black. Nothing else of the picture, and none of its file details. */
async function compose(source: ImageBitmap, areas: readonly Area[]): Promise<Result | null> {
  const frame = frameOf(areas);
  if (!frame) return null;
  const canvas = document.createElement('canvas');
  canvas.width = frame.width;
  canvas.height = frame.height;
  const context = canvas.getContext('2d');
  if (!context) return null;
  context.fillStyle = '#000';
  context.fillRect(0, 0, frame.width, frame.height);
  for (const { x, y, width, height } of areas) {
    context.drawImage(source, x, y, width, height, x - frame.x, y - frame.y, width, height);
  }
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) return null;
  const digest = await digestOfBytes(await blob.arrayBuffer());
  // What is reviewed is the file itself, not what it was made from.
  return { blob, digest, bitmap: await createImageBitmap(blob) };
}

export function ScreenshotCleaner({
  name,
  onSaved,
}: {
  /** Start of the file name. Never taken from the chosen file: its name could be private. */
  name: string;
  onSaved: (digest: string) => void;
}) {
  const notify = useAppStore((s) => s.notify);
  const [source, setSource] = useState<ImageBitmap | null>(null);
  const [areas, setAreas] = useState<readonly Area[]>([]);
  const [made, setMade] = useState<{ result: Result; areas: readonly Area[] } | null>(null);
  // Belongs to exactly these parts: anything changed since needs a new review.
  const result = made?.areas === areas ? made.result : null;

  const discard = () => {
    setSource(null);
    setAreas([]);
    setMade(null);
  };
  const choose = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    discard();
    let problem = fileProblem(file.type, file.size);
    if (!problem) {
      try {
        const bitmap = await createImageBitmap(file);
        problem = sizeProblem(bitmap);
        if (!problem) setSource(bitmap);
      } catch {
        problem = 'unreadable';
      }
    }
    if (problem) notify({ tone: 'error', text: PROBLEM[problem] });
    input.value = '';
  };
  const prepare = async () => {
    if (!source) return;
    const next = await compose(source, areas);
    if (next) setMade({ result: next, areas });
    else notify({ tone: 'error', text: 'The picture could not be made.' });
  };
  const save = (reviewed: Result) => {
    saveBlob(`studio-shot_${name}_${reviewed.digest.slice(0, 8)}.png`, reviewed.blob);
    onSaved(reviewed.digest);
    discard();
    notify({ tone: 'ok', text: 'Cleaned picture saved on this computer. Delete the original.' });
  };

  return (
    <Card title="3. Clean a screenshot">
      <div className="flex flex-col gap-3">
        <p className="text-xs text-ink-mute">
          Everything is covered until you uncover it. Uncover only language names, column headings,
          badges and status words. The original is not stored or sent.
        </p>
        <label className="text-xs">
          <span className="mb-1 block font-medium">Screenshot (.png, .jpg, .webp)</span>
          <input
            type="file"
            accept={IMAGE_TYPES.join(',')}
            onChange={(event) => void choose(event)}
            className={FILE}
          />
        </label>
        {source && !result && (
          <>
            <AreaEditor
              source={source}
              areas={areas}
              onChange={(next) => setAreas(next.slice(0, MAX_AREAS))}
            />
            {uncoveredShare(areas, source) > 0.5 && (
              <p className="text-xs text-warn">
                More than half is uncovered. Uncover only what the example needs.
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <Button onClick={discard}>Discard picture</Button>
              <Button tone="primary" disabled={areas.length === 0} onClick={() => void prepare()}>
                Review picture
              </Button>
            </div>
          </>
        )}
        {result && (
          <Review
            key={result.digest}
            title="Picture, exactly as it will be saved"
            statements={STATEMENTS}
            saveLabel="Save cleaned picture"
            onSave={() => save(result)}
            onCancel={() => setMade(null)}
          >
            <Preview bitmap={result.bitmap} />
          </Review>
        )}
      </div>
    </Card>
  );
}

function Preview({ bitmap }: { bitmap: ImageBitmap }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [zoom, setZoom] = useState<Zoom>('1');
  useEffect(() => {
    canvas.current?.getContext('2d')?.drawImage(bitmap, 0, 0);
  }, [bitmap]);
  return (
    <>
      <Choice label="Size" value={zoom} options={ZOOM} onChange={setZoom} />
      <div
        className="max-h-96 overflow-auto rounded-lg border border-navy-600"
        tabIndex={0}
        role="group"
        aria-label="Cleaned picture"
      >
        <canvas ref={canvas} width={bitmap.width} height={bitmap.height} className={WIDTH[zoom]} />
      </div>
    </>
  );
}

const EMPTY = { left: '', top: '', width: '', height: '' };
const numberIn = (text: string) => (text.trim() === '' ? NaN : Number(text));

function AreaEditor({
  source,
  areas,
  onChange,
}: {
  source: ImageBitmap;
  areas: readonly Area[];
  onChange: (areas: readonly Area[]) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [zoom, setZoom] = useState<Zoom>('1');
  const [drag, setDrag] = useState<{ from: Point; to: Point } | null>(null);
  const [typed, setTyped] = useState(EMPTY);

  useEffect(() => {
    const context = canvas.current?.getContext('2d');
    if (!context) return;
    const { width, height } = source;
    context.drawImage(source, 0, 0);
    // Dark, but readable by the person choosing. The saved file is solid black here.
    context.fillStyle = 'rgba(6, 9, 23, 0.72)';
    context.fillRect(0, 0, width, height);
    const current = drag && areaBetween(drag.from, drag.to, source);
    context.strokeStyle = '#a78bfa';
    context.lineWidth = Math.max(2, Math.round(width / 400));
    for (const { x, y, width: w, height: h } of current ? [...areas, current] : areas) {
      context.drawImage(source, x, y, w, h, x, y, w, h);
      context.strokeRect(x, y, w, h);
    }
  }, [source, areas, drag]);

  const at = (event: PointerEvent<HTMLCanvasElement>): Point => {
    const box = event.currentTarget.getBoundingClientRect();
    return {
      x: ((event.clientX - box.left) * source.width) / box.width,
      y: ((event.clientY - box.top) * source.height) / box.height,
    };
  };
  const add = (from: Point, to: Point): boolean => {
    const area = areaBetween(from, to, source);
    if (area) onChange([...areas, area]);
    return area !== null;
  };
  const addTyped = () => {
    const from = { x: numberIn(typed.left), y: numberIn(typed.top) };
    const to = { x: from.x + numberIn(typed.width), y: from.y + numberIn(typed.height) };
    if (add(from, to)) setTyped(EMPTY);
  };

  return (
    <>
      <p className="text-xs">
        Drag over a part to uncover it. Picture: {source.width} × {source.height}.
      </p>
      <Choice label="Zoom" value={zoom} options={ZOOM} onChange={setZoom} />
      <div
        className="max-h-96 overflow-auto rounded-lg border border-navy-600"
        tabIndex={0}
        role="group"
        aria-label="Screenshot"
      >
        <canvas
          ref={canvas}
          width={source.width}
          height={source.height}
          data-testid="screenshot"
          className={`${WIDTH[zoom]} cursor-crosshair touch-none`}
          onPointerDown={(event) => {
            event.currentTarget.setPointerCapture(event.pointerId);
            setDrag({ from: at(event), to: at(event) });
          }}
          onPointerMove={(event) => {
            if (drag) setDrag({ from: drag.from, to: at(event) });
          }}
          onPointerUp={(event) => {
            if (drag) add(drag.from, at(event));
            setDrag(null);
          }}
          onPointerCancel={() => setDrag(null)}
        />
      </div>
      <details className="text-xs">
        <summary className="cursor-pointer text-ink-mute">Type the numbers instead</summary>
        <div className="mt-2 grid grid-cols-2 gap-2">
          {(['left', 'top', 'width', 'height'] as const).map((field) => (
            <label key={field} className="flex items-center justify-between gap-2 capitalize">
              {field}
              <input
                inputMode="numeric"
                value={typed[field]}
                onChange={(event) => setTyped({ ...typed, [field]: event.target.value })}
                className={`${FIELD} w-16 min-w-0`}
              />
            </label>
          ))}
        </div>
        <Button className="mt-2" onClick={addTyped}>
          Uncover this part
        </Button>
      </details>
      {areas.length > 0 && (
        <ul className="flex flex-col gap-1 text-xs">
          {areas.map((area, index) => (
            <li key={index} className="flex items-center justify-between gap-2">
              <span className="text-ink-mute tabular-nums">
                Part {index + 1}: {area.width} × {area.height}
              </span>
              <Button
                aria-label={`Cover part ${index + 1}`}
                onClick={() => onChange(areas.filter((_, i) => i !== index))}
              >
                Cover
              </Button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
