"""
Media Converter Pro — FastAPI Backend
Handles video/image conversion, URL downloading, watermark detection, and quality enhancement.
"""

import os
import uuid
import shutil
import asyncio
import subprocess
from pathlib import Path
from typing import Optional

from fastapi import FastAPI, UploadFile, File, Form, WebSocket, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse

# ---- Config ----
UPLOAD_DIR = Path("./temp/uploads")
OUTPUT_DIR = Path("./temp/outputs")
UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
OUTPUT_DIR.mkdir(parents=True, exist_ok=True)

# Get bundled ffmpeg path
try:
    import imageio_ffmpeg
    FFMPEG_PATH = imageio_ffmpeg.get_ffmpeg_exe()
except ImportError:
    FFMPEG_PATH = "ffmpeg"  # fallback to system ffmpeg

# ---- App ----
app = FastAPI(title="Media Converter Pro API", version="1.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Store active WebSocket connections for progress updates
active_connections: dict[str, WebSocket] = {}


# ============================================================
# HEALTH CHECK
# ============================================================
@app.get("/api/health")
async def health_check():
    """Health check endpoint."""
    ffmpeg_ok = os.path.exists(FFMPEG_PATH) or shutil.which("ffmpeg") is not None

    # Check yt-dlp
    try:
        import yt_dlp
        ytdlp_ok = True
    except ImportError:
        ytdlp_ok = False

    # Check OpenCV
    try:
        import cv2
        opencv_ok = True
    except ImportError:
        opencv_ok = False

    return {
        "status": "healthy",
        "services": {
            "ffmpeg": ffmpeg_ok,
            "yt_dlp": ytdlp_ok,
            "opencv": opencv_ok,
        }
    }


# ============================================================
# FILE CONVERSION
# ============================================================
@app.post("/api/convert")
async def convert_file(
    file: UploadFile = File(...),
    format_to: str = Form("mp4"),
    quality: int = Form(80),
    resolution: str = Form("original"),
    fps: int = Form(30),
    preserve_metadata: bool = Form(True),
):
    """Convert a video or image file to the specified format."""
    job_id = str(uuid.uuid4())[:8]
    ext = file.filename.split(".")[-1].lower() if file.filename else "unknown"
    input_path = UPLOAD_DIR / f"{job_id}_input.{ext}"
    output_path = OUTPUT_DIR / f"{job_id}_output.{format_to}"

    # Save uploaded file
    try:
        with open(input_path, "wb") as f:
            content = await file.read()
            f.write(content)
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to save file: {str(e)}")

    # Determine if it's video or image conversion
    video_formats = {"mp4", "webm", "avi", "mov", "mkv", "gif"}
    image_formats = {"png", "jpg", "jpeg", "webp", "bmp", "tiff"}

    try:
        if format_to in video_formats or ext in video_formats:
            await convert_video(input_path, output_path, format_to, quality, resolution, fps, preserve_metadata)
        elif format_to in image_formats or ext in image_formats:
            await convert_image(input_path, output_path, format_to, quality)
        else:
            # Try as video by default
            await convert_video(input_path, output_path, format_to, quality, resolution, fps, preserve_metadata)

        if not output_path.exists():
            raise HTTPException(status_code=500, detail="Conversion produced no output file")

        return FileResponse(
            path=str(output_path),
            filename=f"converted.{format_to}",
            media_type="application/octet-stream",
        )
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Conversion failed: {str(e)}")
    finally:
        # Cleanup input (output will be cleaned up after download)
        if input_path.exists():
            input_path.unlink()


async def convert_video(
    input_path: Path,
    output_path: Path,
    format_to: str,
    quality: int,
    resolution: str,
    fps: int,
    preserve_metadata: bool,
):
    """Convert video using FFmpeg."""
    cmd = [FFMPEG_PATH, "-i", str(input_path), "-y"]

    # Quality (CRF for video, lower = better)
    crf = max(0, 51 - int(quality * 0.51))  # Map 0-100 quality to 51-0 CRF
    cmd.extend(["-crf", str(crf)])

    # Resolution
    if resolution != "original":
        resolution_map = {
            "3840x2160": "3840:2160",
            "1920x1080": "1920:1080",
            "1280x720": "1280:720",
            "854x480": "854:480",
            "640x360": "640:360",
        }
        if resolution in resolution_map:
            cmd.extend(["-vf", f"scale={resolution_map[resolution]}"])

    # FPS
    cmd.extend(["-r", str(fps)])

    # Metadata
    if not preserve_metadata:
        cmd.extend(["-map_metadata", "-1"])

    # Format-specific settings
    if format_to == "mp4":
        cmd.extend(["-c:v", "libx264", "-c:a", "aac"])
    elif format_to == "webm":
        cmd.extend(["-c:v", "libvpx-vp9", "-c:a", "libopus"])
    elif format_to == "gif":
        cmd.extend(["-vf", f"fps={min(fps, 15)},scale=480:-1:flags=lanczos"])
    elif format_to == "avi":
        cmd.extend(["-c:v", "mpeg4", "-c:a", "mp3"])
    elif format_to == "mov":
        cmd.extend(["-c:v", "libx264", "-c:a", "aac", "-f", "mov"])

    cmd.append(str(output_path))

    process = await asyncio.create_subprocess_exec(
        *cmd,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
    _, stderr = await process.communicate()

    if process.returncode != 0:
        raise RuntimeError(f"FFmpeg error: {stderr.decode()[:500]}")


async def convert_image(
    input_path: Path,
    output_path: Path,
    format_to: str,
    quality: int,
):
    """Convert image using FFmpeg."""
    cmd = [FFMPEG_PATH, "-i", str(input_path), "-y"]

    if format_to in ("jpg", "jpeg"):
        cmd.extend(["-q:v", str(max(1, 31 - int(quality * 0.31)))])
    elif format_to == "webp":
        cmd.extend(["-quality", str(quality)])
    elif format_to == "png":
        cmd.extend(["-compression_level", "6"])

    cmd.append(str(output_path))

    process = await asyncio.create_subprocess_exec(
        *cmd,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
    _, stderr = await process.communicate()

    if process.returncode != 0:
        raise RuntimeError(f"FFmpeg error: {stderr.decode()[:500]}")


# ============================================================
# URL VIDEO DOWNLOADER
# ============================================================
@app.post("/api/video/fetch-info")
async def fetch_video_info(data: dict):
    """Fetch video metadata from a URL using yt-dlp."""
    url = data.get("url", "")
    if not url:
        raise HTTPException(status_code=400, detail="URL is required")

    try:
        import yt_dlp

        ydl_opts = {
            "quiet": True,
            "no_warnings": True,
            "skip_download": True,
            "impersonate": "chrome110",
        }

        with yt_dlp.YoutubeDL(ydl_opts) as ydl:
            info = ydl.extract_info(url, download=False)

        duration_seconds = info.get("duration", 0)
        minutes = duration_seconds // 60
        seconds = duration_seconds % 60

        return {
            "title": info.get("title", "Unknown"),
            "duration": f"{minutes}:{seconds:02d}",
            "resolution": f"{info.get('width', '?')}x{info.get('height', '?')}",
            "platform": info.get("extractor", "Unknown"),
            "thumbnail": info.get("thumbnail", ""),
            "filesize": info.get("filesize_approx", 0),
            "formats_available": len(info.get("formats", [])),
        }
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Failed to fetch video info: {str(e)}")


@app.post("/api/video/download")
async def download_video(data: dict):
    """Download a video from URL using yt-dlp."""
    url = data.get("url", "")
    format_to = data.get("format", "mp4")

    if not url:
        raise HTTPException(status_code=400, detail="URL is required")

    job_id = str(uuid.uuid4())[:8]
    output_path = OUTPUT_DIR / f"{job_id}_download.{format_to}"

    try:
        import yt_dlp

        ydl_opts = {
            "outtmpl": str(output_path.with_suffix("")),
            "format": "bestvideo[ext=mp4]+bestaudio[ext=m4a]/best[ext=mp4]/best",
            "merge_output_format": format_to,
            "quiet": True,
            "impersonate": "chrome110",
        }

        with yt_dlp.YoutubeDL(ydl_opts) as ydl:
            ydl.download([url])

        # yt-dlp might add extension, find the actual file
        actual_file = None
        for f in OUTPUT_DIR.iterdir():
            if f.name.startswith(f"{job_id}_download"):
                actual_file = f
                break

        if actual_file and actual_file.exists():
            return FileResponse(
                path=str(actual_file),
                filename=f"downloaded.{format_to}",
                media_type="application/octet-stream",
            )
        else:
            raise HTTPException(status_code=500, detail="Download completed but file not found")
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Download failed: {str(e)}")


# ============================================================
# WATERMARK DETECTION & REMOVAL
# ============================================================
@app.post("/api/video/detect-watermark")
async def detect_watermark(file: UploadFile = File(...)):
    """Detect watermarks in a video frame using OpenCV."""
    try:
        import cv2
        import numpy as np

        job_id = str(uuid.uuid4())[:8]
        input_path = UPLOAD_DIR / f"{job_id}_wm.{file.filename.split('.')[-1]}"

        with open(input_path, "wb") as f:
            content = await file.read()
            f.write(content)

        # Read first frame
        cap = cv2.VideoCapture(str(input_path))
        ret, frame = cap.read()
        cap.release()

        if not ret:
            raise HTTPException(status_code=400, detail="Could not read video frame")

        h, w = frame.shape[:2]

        # Simple watermark detection heuristic:
        # Look for semi-transparent overlays in typical watermark regions
        # (corners and edges of the frame)
        gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
        edges = cv2.Canny(gray, 50, 150)

        # Check common watermark regions
        regions = {
            "top-left": edges[0:h//6, 0:w//4],
            "top-right": edges[0:h//6, 3*w//4:w],
            "bottom-left": edges[5*h//6:h, 0:w//4],
            "bottom-right": edges[5*h//6:h, 3*w//4:w],
            "center": edges[h//3:2*h//3, w//3:2*w//3],
        }

        detections = []
        for region_name, region in regions.items():
            edge_density = np.count_nonzero(region) / region.size
            if edge_density > 0.05:  # Threshold for watermark detection
                confidence = min(95, int(edge_density * 500))
                detections.append({
                    "region": region_name,
                    "confidence": confidence,
                })

        # Cleanup
        if input_path.exists():
            input_path.unlink()

        return {
            "watermark_detected": len(detections) > 0,
            "detections": detections,
            "overall_confidence": max((d["confidence"] for d in detections), default=0),
        }
    except ImportError:
        raise HTTPException(status_code=500, detail="OpenCV not installed")
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Detection failed: {str(e)}")


@app.post("/api/video/remove-watermark")
async def remove_watermark(
    file: UploadFile = File(...),
    method: str = Form("inpaint"),
    region: str = Form("bottom-right"),
):
    """Remove watermark from video using OpenCV inpainting."""
    try:
        import cv2
        import numpy as np

        job_id = str(uuid.uuid4())[:8]
        ext = file.filename.split(".")[-1] if file.filename else "mp4"
        input_path = UPLOAD_DIR / f"{job_id}_wm_in.{ext}"
        output_path = OUTPUT_DIR / f"{job_id}_wm_out.{ext}"

        with open(input_path, "wb") as f:
            content = await file.read()
            f.write(content)

        cap = cv2.VideoCapture(str(input_path))
        fps_val = cap.get(cv2.CAP_PROP_FPS)
        w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
        h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
        fourcc = cv2.VideoWriter_fourcc(*"mp4v")
        out = cv2.VideoWriter(str(output_path), fourcc, fps_val, (w, h))

        # Define watermark mask based on region
        region_coords = {
            "top-left": (0, 0, w//4, h//6),
            "top-right": (3*w//4, 0, w, h//6),
            "bottom-left": (0, 5*h//6, w//4, h),
            "bottom-right": (3*w//4, 5*h//6, w, h),
            "center": (w//3, h//3, 2*w//3, 2*h//3),
        }

        # If "all", process every region; otherwise just the selected one
        if region == "all":
            regions_to_process = list(region_coords.values())
        else:
            regions_to_process = [region_coords.get(region, region_coords["bottom-right"])]

        while True:
            ret, frame = cap.read()
            if not ret:
                break

            if method == "inpaint":
                mask = np.zeros((h, w), dtype=np.uint8)
                for (x1, y1, x2, y2) in regions_to_process:
                    mask[y1:y2, x1:x2] = 255
                frame = cv2.inpaint(frame, mask, inpaintRadius=7, flags=cv2.INPAINT_TELEA)
            elif method == "blur":
                for (x1, y1, x2, y2) in regions_to_process:
                    roi = frame[y1:y2, x1:x2]
                    blurred = cv2.GaussianBlur(roi, (51, 51), 0)
                    frame[y1:y2, x1:x2] = blurred
            elif method == "crop":
                # Crop all edges to remove watermarks from any corner
                margin_y = h // 6
                margin_x = w // 4
                frame = frame[margin_y:h-margin_y, margin_x:w-margin_x]
                frame = cv2.resize(frame, (w, h))

            out.write(frame)

        cap.release()
        out.release()

        # Re-encode with ffmpeg for proper format
        final_path = OUTPUT_DIR / f"{job_id}_final.{ext}"
        cmd = [FFMPEG_PATH, "-i", str(output_path), "-y",
               "-c:v", "libx264", "-crf", "18", str(final_path)]
        process = await asyncio.create_subprocess_exec(
            *cmd, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE
        )
        await process.communicate()

        result_path = final_path if final_path.exists() else output_path

        # Cleanup
        if input_path.exists():
            input_path.unlink()

        return FileResponse(
            path=str(result_path),
            filename=f"watermark_removed.{ext}",
            media_type="application/octet-stream",
        )
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Watermark removal failed: {str(e)}")


# ============================================================
# QUALITY ENHANCEMENT
# ============================================================
@app.post("/api/video/enhance")
async def enhance_video(
    file: UploadFile = File(...),
    upscale: int = Form(2),
    noise_reduction: int = Form(50),
    sharpness: int = Form(50),
):
    """Enhance video quality using OpenCV and FFmpeg filters."""
    try:
        import cv2
        import numpy as np

        job_id = str(uuid.uuid4())[:8]
        ext = file.filename.split(".")[-1] if file.filename else "mp4"
        input_path = UPLOAD_DIR / f"{job_id}_enh_in.{ext}"
        output_path = OUTPUT_DIR / f"{job_id}_enh_out.{ext}"

        with open(input_path, "wb") as f:
            content = await file.read()
            f.write(content)

        cap = cv2.VideoCapture(str(input_path))
        fps_val = cap.get(cv2.CAP_PROP_FPS)
        w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
        h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))

        new_w = w * upscale
        new_h = h * upscale

        fourcc = cv2.VideoWriter_fourcc(*"mp4v")
        out = cv2.VideoWriter(str(output_path), fourcc, fps_val, (new_w, new_h))

        while True:
            ret, frame = cap.read()
            if not ret:
                break

            # Upscale
            if upscale > 1:
                frame = cv2.resize(frame, (new_w, new_h), interpolation=cv2.INTER_CUBIC)

            # Noise reduction
            if noise_reduction > 0:
                strength = max(1, noise_reduction // 10)
                frame = cv2.fastNlMeansDenoisingColored(frame, None, strength, strength, 7, 21)

            # Sharpness
            if sharpness > 0:
                sigma = max(0.5, sharpness / 50.0)
                blurred = cv2.GaussianBlur(frame, (0, 0), sigma)
                frame = cv2.addWeighted(frame, 1.5, blurred, -0.5, 0)

            out.write(frame)

        cap.release()
        out.release()

        # Re-encode
        final_path = OUTPUT_DIR / f"{job_id}_enh_final.{ext}"
        cmd = [FFMPEG_PATH, "-i", str(output_path), "-y",
               "-c:v", "libx264", "-crf", "18", str(final_path)]
        process = await asyncio.create_subprocess_exec(
            *cmd, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE
        )
        await process.communicate()

        result_path = final_path if final_path.exists() else output_path

        if input_path.exists():
            input_path.unlink()

        return FileResponse(
            path=str(result_path),
            filename=f"enhanced.{ext}",
            media_type="application/octet-stream",
        )
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Enhancement failed: {str(e)}")


# ============================================================
# WEBSOCKET PROGRESS
# ============================================================
@app.websocket("/ws/progress/{job_id}")
async def websocket_progress(websocket: WebSocket, job_id: str):
    """WebSocket endpoint for real-time progress updates."""
    await websocket.accept()
    active_connections[job_id] = websocket
    try:
        while True:
            await websocket.receive_text()
    except Exception:
        pass
    finally:
        active_connections.pop(job_id, None)


async def send_progress(job_id: str, progress: int, message: str):
    """Send progress update to a specific WebSocket connection."""
    ws = active_connections.get(job_id)
    if ws:
        try:
            await ws.send_json({"progress": progress, "message": message})
        except Exception:
            active_connections.pop(job_id, None)


# ============================================================
# CLEANUP
# ============================================================
@app.on_event("startup")
async def startup_cleanup():
    """Clean old temp files on startup."""
    for directory in [UPLOAD_DIR, OUTPUT_DIR]:
        for f in directory.iterdir():
            try:
                f.unlink()
            except Exception:
                pass


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8000)
