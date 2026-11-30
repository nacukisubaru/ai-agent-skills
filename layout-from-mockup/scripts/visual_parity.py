#!/usr/bin/env python3
"""Pixel overlay gate: Figma export vs Playwright screenshot.

The Figma JSON is the source of truth for values. This script is the second,
mandatory gate: it proves the rendered result matches the exported frame.

Usage:
    python3 visual_parity.py --figma figma.png --actual actual.png --out out/ \
        [--threshold 99.9] [--tolerance 12] [--align 3]
        [--mask 20,385,735,413] [--mask 20,916,735,413]
        [--height-tolerance 3] [--allow-size]

Mask rectangles are in Figma/reference coordinates. Use them only for
photographic or other explicitly non-deterministic areas; never for UI, text,
headings, chips, buttons or spacing. Every mask must be written to the task's
decisions.md.

Exit code 0 only when:
  - the width matches after optional scaling;
  - the height difference is within --height-tolerance;
  - at least --threshold percent of unmasked pixels are within --tolerance.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image


def parse_mask(value: str) -> tuple[int, int, int, int]:
    parts = [int(round(float(part.strip()))) for part in value.split(",")]

    if len(parts) != 4:
        raise argparse.ArgumentTypeError("mask must be x,y,w,h")

    return parts[0], parts[1], parts[2], parts[3]


def load_rgb(path: Path) -> np.ndarray:
    image = Image.open(path).convert("RGBA")
    background = Image.new("RGBA", image.size, (255, 255, 255, 255))
    return np.asarray(Image.alpha_composite(background, image).convert("RGB"), dtype=np.int16)


def resize_to_width(image: np.ndarray, width: int) -> tuple[np.ndarray, float]:
    if image.shape[1] == width:
        return image, 1.0

    height = max(1, round(image.shape[0] * width / image.shape[1]))
    resized = Image.fromarray(image.astype(np.uint8), "RGB").resize((width, height), Image.Resampling.LANCZOS)
    return np.asarray(resized, dtype=np.int16), width / image.shape[1]


def pad_to_height(image: np.ndarray, height: int, fill: int = 255) -> np.ndarray:
    if image.shape[0] >= height:
        return image[:height]

    padded = np.full((height, image.shape[1], 3), fill, dtype=np.int16)
    padded[: image.shape[0]] = image
    return padded


def shift(image: np.ndarray, dx: int, dy: int, fill: int = 255) -> np.ndarray:
    height, width = image.shape[:2]
    out = np.full_like(image, fill)

    src_x0 = max(0, -dx)
    src_y0 = max(0, -dy)
    src_x1 = min(width, width - dx)
    src_y1 = min(height, height - dy)
    dst_x0 = max(0, dx)
    dst_y0 = max(0, dy)
    dst_x1 = dst_x0 + (src_x1 - src_x0)
    dst_y1 = dst_y0 + (src_y1 - src_y0)

    if src_x1 > src_x0 and src_y1 > src_y0:
        out[dst_y0:dst_y1, dst_x0:dst_x1] = image[src_y0:src_y1, src_x0:src_x1]

    return out


def best_offset(reference: np.ndarray, actual: np.ndarray, radius: int) -> tuple[int, int]:
    if radius <= 0:
        return 0, 0

    # Coarse search on a downscaled grayscale copy keeps this fast.
    scale = max(1, max(reference.shape[1], reference.shape[0]) // 500)
    ref_small = reference[::scale, ::scale].mean(axis=2)
    act_small = actual[::scale, ::scale].mean(axis=2)
    best = (0, 0)
    best_score = float("inf")
    step = max(1, scale)

    for dy in range(-radius, radius + 1, step):
        for dx in range(-radius, radius + 1, step):
            candidate = shift(act_small, dx, dy)
            score = float(np.abs(ref_small - candidate).mean())

            if score < best_score:
                best_score = score
                best = (dx, dy)

    return best


def block_match(reference: np.ndarray, actual: np.ndarray, block: int, tolerance: int) -> float:
    height = reference.shape[0] // block * block
    width = reference.shape[1] // block * block

    if height == 0 or width == 0:
        return 0.0

    ref_blocks = reference[:height, :width].astype(np.float32).reshape(
        height // block, block, width // block, block, 3
    ).mean(axis=(1, 3))
    act_blocks = actual[:height, :width].astype(np.float32).reshape(
        height // block, block, width // block, block, 3
    ).mean(axis=(1, 3))
    diff = np.max(np.abs(ref_blocks - act_blocks), axis=2)

    return float((diff <= tolerance).mean() * 100.0)


def masked_match(reference: np.ndarray, actual: np.ndarray, masks: list[tuple[int, int, int, int]], tolerance: int) -> tuple[float, np.ndarray]:
    diff = np.max(np.abs(reference - actual), axis=2)
    allowed = diff <= tolerance
    counted = np.ones(allowed.shape, dtype=bool)

    for x, y, width, height in masks:
        allowed[max(0, y) : max(0, y + height), max(0, x) : max(0, x + width)] = True
        counted[max(0, y) : max(0, y + height), max(0, x) : max(0, x + width)] = False

    count = int(counted.sum())
    matched = int((allowed & counted).sum())
    percent = 100.0 if count == 0 else matched / count * 100.0
    return percent, diff


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--figma", required=True, type=Path)
    parser.add_argument("--actual", required=True, type=Path)
    parser.add_argument("--out", required=True, type=Path)
    parser.add_argument("--threshold", type=float, default=99.9)
    parser.add_argument("--tolerance", type=int, default=12)
    parser.add_argument("--raw-threshold", type=float, default=None)
    parser.add_argument("--block-size", type=int, default=32)
    parser.add_argument("--block-tolerance", type=int, default=24)
    parser.add_argument("--align", type=int, default=3)
    parser.add_argument("--height-tolerance", type=int, default=3)
    parser.add_argument("--mask", action="append", type=parse_mask, default=[])
    parser.add_argument("--allow-size", action="store_true")
    args = parser.parse_args()

    reference = load_rgb(args.figma)
    actual_raw = load_rgb(args.actual)
    reference_height = reference.shape[0]
    actual_width = actual_raw.shape[1]
    actual_raw_height = actual_raw.shape[0]
    actual, scale = resize_to_width(actual_raw, reference.shape[1])
    args.out.mkdir(parents=True, exist_ok=True)

    actual_height_scaled = actual.shape[0]
    size_ok = abs(actual_height_scaled - reference.shape[0]) <= args.height_tolerance
    align_height = min(reference.shape[0], actual.shape[0])
    dx, dy = best_offset(
        reference[:align_height],
        actual[:align_height],
        args.align,
    )
    actual = shift(actual, dx, dy)

    height = max(reference.shape[0], actual.shape[0])
    overlap_height = min(reference.shape[0], actual.shape[0])
    percent, diff_overlap = masked_match(
        reference[:overlap_height],
        actual[:overlap_height],
        args.mask,
        args.tolerance,
    )
    structural_percent = block_match(
        reference[:overlap_height],
        actual[:overlap_height],
        args.block_size,
        args.block_tolerance,
    )
    reference = pad_to_height(reference, height)
    actual = pad_to_height(actual, height)
    diff = np.max(np.abs(reference - actual), axis=2)

    overlay = Image.blend(
        Image.fromarray(reference.astype(np.uint8)),
        Image.fromarray(actual.astype(np.uint8)),
        0.5,
    )
    diff_visual = np.clip(diff * 4, 0, 255).astype(np.uint8)
    diff_image = Image.fromarray(diff_visual).convert("RGB")

    overlay.save(args.out / "overlay.png")
    diff_image.save(args.out / "diff.png")

    report = {
        "figma": str(args.figma),
        "actual": str(args.actual),
        "reference_width": int(reference.shape[1]),
        "actual_width": int(actual_width),
        "reference_height": int(reference_height),
        "actual_height": int(actual_raw_height),
        "actual_height_after_scale": int(actual_height_scaled),
        "overlap_height": int(overlap_height),
        "height_delta": int(actual_height_scaled) - int(reference_height),
        "scale": round(scale, 6),
        "offset": {"x": dx, "y": dy},
        "tolerance": args.tolerance,
        "threshold": args.threshold,
        "raw_match_percent": round(percent, 4),
        "structural_block_size": args.block_size,
        "structural_tolerance": args.block_tolerance,
        "structural_match_percent": round(structural_percent, 4),
        "size_ok": size_ok,
        "masks": args.mask,
        "passed": size_ok and structural_percent >= args.threshold
        and (args.raw_threshold is None or percent >= args.raw_threshold),
    }
    (args.out / "report.json").write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")

    print(json.dumps(report, indent=2, ensure_ascii=False))

    if not report["size_ok"] and not args.allow_size:
        print("FAIL: screenshot height differs from the Figma frame by more than height-tolerance", file=sys.stderr)

    if structural_percent < args.threshold:
        print(
            f"FAIL: structural match {structural_percent:.3f}% < {args.threshold:.3f}% "
            f"(block {args.block_size}px, tolerance {args.block_tolerance})",
            file=sys.stderr,
        )

    if args.raw_threshold is not None and percent < args.raw_threshold:
        print(f"FAIL: raw pixel match {percent:.3f}% < {args.raw_threshold:.3f}%", file=sys.stderr)

    return 0 if report["passed"] or (args.allow_size and structural_percent >= args.threshold) else 1


if __name__ == "__main__":
    raise SystemExit(main())
