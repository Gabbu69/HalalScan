import { useState, useEffect } from "react";
import { RotateCw, ZoomIn } from "lucide-react";
import { useCopy } from "../utils/copy";

export function PhotoReview({
  src,
  retry,
  proof,
}: {
  proof?: boolean;
  src: string;
  retry: (url: string) => void;
}) {
  const c = useCopy();
  const [zoom, setZoom] = useState(false),
    [turn, setTurn] = useState(0),
    [warning, setWarning] = useState(false),
    [edges, setEdges] = useState([0, 0, 0, 0]);
  useEffect(() => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement("canvas");
      const w = (canvas.width = 320),
        h = (canvas.height = 200);
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.drawImage(img, 0, 0, w, h);
      const d = ctx.getImageData(0, 0, w, h).data;
      let blown = 0,
        edges = 0;
      for (let i = 4; i < d.length; i += 4) {
        if (d[i] > 251 && d[i + 1] > 251 && d[i + 2] > 251) blown++;
        if (Math.abs(d[i] - d[i - 4]) > 48) edges++;
      }
      setWarning(edges < w * h * 0.008 || blown > w * h * 0.87);
    };
    img.src = src;
    return () => {
      img.onload = null;
    };
  }, [src]);
  async function read() {
    const img = new Image();
    img.src = src;
    await img.decode();
    const canvas = document.createElement("canvas"),
      [l, t, r, b] = edges;
    const w = (img.width * (100 - l - r)) / 100,
      h = (img.height * (100 - t - b)) / 100;
    canvas.width = turn % 2 ? h : w;
    canvas.height = turn % 2 ? w : h;
    const ctx = canvas.getContext("2d")!;
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.rotate((turn * Math.PI) / 2);
    ctx.drawImage(
      img,
      (img.width * l) / 100,
      (img.height * t) / 100,
      w,
      h,
      -w / 2,
      -h / 2,
      w,
      h,
    );
    retry(canvas.toDataURL("image/jpeg", 0.91));
  }
  return (
    <div className="panel stack">
      <div
        style={{
          overflow: "auto",
          maxHeight: 420,
          background: "#122d25",
          borderRadius: 14,
        }}
      >
        <img
          src={src}
          alt={c("photo")}
          style={{
            width: zoom ? "180%" : "100%",
            maxWidth: "none",
            clipPath:
              "inset(" +
              [edges[1], edges[2], edges[3], edges[0]].join("% ") +
              "%)",
          }}
        />
      </div>
      {warning && (
        <p role="status" className="notice notice-warning">
          {c("glare")}
        </p>
      )}
      <div className="actions">
        <button
          className="btn btn-secondary"
          aria-pressed={zoom}
          onClick={() => setZoom(!zoom)}
        >
          <ZoomIn size={17} />
          {c("zoom")}
        </button>
        <button
          className="btn btn-secondary"
          onClick={() => setTurn((turn + 1) % 4)}
        >
          <RotateCw size={17} />
          {turn * 90}°
        </button>
        <button className="btn btn-primary" onClick={read}>
          {proof ? "Apply crop" : c("readAgain")}
        </button>
      </div>
      <details>
        <summary>{proof ? "Crop evidence" : c("trim")}</summary>
        <div dir="ltr">
          {["Left", "Top", "Right", "Bottom"].map((edge, i) => (
            <label key={edge} className="setting-row">
              {edge} {edges[i]}%
              <input
                type="range"
                min={0}
                max={46}
                value={edges[i]}
                onChange={(e) =>
                  setEdges(edges.map((v, j) => (j === i ? +e.target.value : v)))
                }
              />
            </label>
          ))}
        </div>
      </details>
    </div>
  );
}
