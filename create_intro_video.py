import os
import subprocess
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageFilter
import imageio_ffmpeg

W, H = 1080, 1920
FPS = 30

ARTIFACT_DIR = r"C:\Users\SUGHAN RITHVIK K\.gemini\antigravity\brain\31d8e133-9290-4cf3-bd2a-8da7bcd2865f"
DOCS_IMG_DIR = os.path.join(os.getcwd(), "docs", "guide_images")
OUT_WORKSPACE = os.path.join(os.getcwd(), "SugarCubes_LoyaltyApp_Intro.mp4")
OUT_ARTIFACT = os.path.join(ARTIFACT_DIR, "SugarCubes_LoyaltyApp_Intro.mp4")

FONT_BOLD = r"C:\Windows\Fonts\segoeuib.ttf"
FONT_REG = r"C:\Windows\Fonts\segoeui.ttf"
FONT_SEMI = r"C:\Windows\Fonts\segoeuisl.ttf"

STEPS = [
    ("step1_download_app.png", "Step 1 of 9", "Download or Open Web Pass", "Install the APK or tap Instant Web Pass — no setup hassle"),
    ("step2_sign_in.png", "Step 2 of 9", "Quick Sign In or Register", "Sign in with your 10-digit mobile number in seconds"),
    ("step3_loyalty_card.png", "Step 3 of 9", "Your 11-Tick VIP Card", "Track your ticks, member barcode & rewards in real time"),
    ("step4_scanner.png", "Step 4 of 9", "Scan Store Counter QR", "Tap Scan Store QR at checkout using your live camera"),
    ("step5_store_qr_action.png", "Step 5 of 9", "Instant Visit Actions", "Collect +1 purchase tick or redeem your reward in one tap"),
    ("step6_milestone_unlocked.png", "Step 6 of 9", "Unlock 20% & 50% OFF", "Hit Tick 5 for 20% OFF and Tick 8 for 50% OFF"),
    ("step7_gift_voucher_claim.png", "Step 7 of 9", "Claim Your Free Gift!", "Complete 11 ticks to unlock your Free Gift Voucher"),
    ("step8_customer_profile.png", "Step 8 of 9", "Edit Profile Anytime", "Update your name anytime while your phone stays locked"),
    ("step9_google_review.png", "Step 9 of 9", "Rate Us on Google", "Tap Love Sugar Cubes? to leave a 5-star Google review"),
]


def make_bg():
    """Create a rich dark espresso & warm gold gradient background."""
    y = np.linspace(0, 1, H)[:, None]
    x = np.linspace(0, 1, W)[None, :]
    # Base dark espresso (#140e0a -> #241810 -> #120c08)
    r = (20 + 22 * np.sin(y * np.pi) + 12 * (1 - np.abs(x - 0.5) * 2)).clip(0, 255)
    g = (14 + 14 * np.sin(y * np.pi) + 8 * (1 - np.abs(x - 0.5) * 2)).clip(0, 255)
    b = (10 + 7 * np.sin(y * np.pi) + 0 * x).clip(0, 255)
    arr = np.stack([r, g, b], axis=-1).astype(np.uint8)
    # Broadcast to full (H, W, 3)
    arr = np.broadcast_to(arr, (H, W, 3)).copy()
    img = Image.fromarray(arr, mode="RGB")
    draw = ImageDraw.Draw(img, "RGBA")
    # Subtle warm gold top glow
    draw.ellipse([W // 2 - 420, -220, W // 2 + 420, 460], fill=(217, 155, 38, 28))
    draw.ellipse([W // 2 - 380, H - 380, W // 2 + 380, H + 260], fill=(217, 155, 38, 20))
    return img


BASE_BG = make_bg()


def draw_centered_text(draw, y, text, font, fill):
    bbox = draw.textbbox((0, 0), text, font=font)
    tw = bbox[2] - bbox[0]
    th = bbox[3] - bbox[1]
    draw.text(((W - tw) // 2, y), text, font=font, fill=fill)
    return th


def round_corners(im, radius):
    mask = Image.new("L", im.size, 0)
    d = ImageDraw.Draw(mask)
    d.rounded_rectangle([0, 0, im.size[0], im.size[1]], radius=radius, fill=255)
    out = im.convert("RGBA")
    out.putalpha(mask)
    return out


def make_intro_slide():
    img = BASE_BG.copy()
    draw = ImageDraw.Draw(img, "RGBA")

    # Logo
    logo = Image.open(os.path.join(os.getcwd(), "assets", "logo.png")).convert("RGBA")
    logo = logo.resize((320, 320), Image.Resampling.LANCZOS)
    img.paste(logo, ((W - 320) // 2, 460), logo)

    f_badge = ImageFont.truetype(FONT_BOLD, 30)
    f_title = ImageFont.truetype(FONT_BOLD, 74)
    f_sub = ImageFont.truetype(FONT_REG, 40)
    f_pill = ImageFont.truetype(FONT_BOLD, 34)

    # Top pill
    badge_txt = "SUGAR CUBES HOPES"
    bw = draw.textbbox((0, 0), badge_txt, font=f_badge)[2] + 64
    bx = (W - bw) // 2
    draw.rounded_rectangle([bx, 830, bx + bw, 896], radius=33, fill=(245, 180, 60, 38), outline=(245, 180, 60, 180), width=2)
    draw_centered_text(draw, 845, badge_txt, f_badge, (251, 211, 120))

    draw_centered_text(draw, 940, "Loyalty Reward App", f_title, (255, 255, 255))
    draw_centered_text(draw, 1045, "Your Digital 11-Tick VIP Pass", f_sub, (214, 200, 185))

    # Feature pills
    pills = [
        "1. Scan In-Store QR",
        "2. Unlock 20% & 50% OFF",
        "3. Claim Your Free Gift!"
    ]
    py = 1190
    for p in pills:
        pw = 580
        px = (W - pw) // 2
        draw.rounded_rectangle([px, py, px + pw, py + 82], radius=41, fill=(255, 255, 255, 18), outline=(245, 180, 60, 110), width=2)
        draw_centered_text(draw, py + 19, p, f_pill, (255, 244, 220))
        py += 108

    draw_centered_text(draw, 1740, "HOW IT WORKS — STEP BY STEP", ImageFont.truetype(FONT_BOLD, 28), (245, 180, 60))
    return img


def make_step_slide(idx, img_name, badge, title, subtitle):
    img = BASE_BG.copy()
    draw = ImageDraw.Draw(img, "RGBA")

    f_badge = ImageFont.truetype(FONT_BOLD, 30)
    f_title = ImageFont.truetype(FONT_BOLD, 56)
    f_sub = ImageFont.truetype(FONT_REG, 32)

    # Step Badge Pill
    bw = draw.textbbox((0, 0), badge.upper(), font=f_badge)[2] + 60
    bx = (W - bw) // 2
    draw.rounded_rectangle([bx, 78, bx + bw, 138], radius=30, fill=(245, 180, 60, 42), outline=(245, 180, 60, 210), width=2)
    draw_centered_text(draw, 90, badge.upper(), f_badge, (253, 218, 130))

    # Headline & Subtitle
    draw_centered_text(draw, 165, title, f_title, (255, 255, 255))
    draw_centered_text(draw, 245, subtitle, f_sub, (215, 202, 188))

    # Phone Frame + Screenshot
    shot_path = os.path.join(DOCS_IMG_DIR, img_name)
    shot = Image.open(shot_path).convert("RGBA")

    # Target phone screen dimensions inside 1080x1920
    # Original aspect: 824 x 1830 (~0.4503)
    target_h = 1460
    target_w = int(target_h * (shot.width / shot.height))  # ~657 px
    shot_resized = shot.resize((target_w, target_h), Image.Resampling.LANCZOS)
    shot_rounded = round_corners(shot_resized, 44)

    px = (W - target_w) // 2
    py = 335

    # Soft glow/shadow behind phone
    shadow = Image.new("RGBA", (target_w + 40, target_h + 40), (0, 0, 0, 0))
    sd = ImageDraw.Draw(shadow)
    sd.rounded_rectangle([10, 10, target_w + 30, target_h + 30], radius=54, fill=(0, 0, 0, 170))
    shadow = shadow.filter(ImageFilter.GaussianBlur(18))
    img.paste(shadow, (px - 20, py - 10), shadow)

    # Phone bezel border
    draw.rounded_rectangle([px - 10, py - 10, px + target_w + 10, py + target_h + 10], radius=52, fill=(32, 26, 22, 255), outline=(245, 180, 60, 160), width=3)
    img.paste(shot_rounded, (px, py), shot_rounded)

    # Bottom Progress Bar
    bar_w = 720
    bar_x = (W - bar_w) // 2
    bar_y = 1850
    draw.rounded_rectangle([bar_x, bar_y, bar_x + bar_w, bar_y + 12], radius=6, fill=(255, 255, 255, 35))
    fill_w = int(bar_w * ((idx + 1) / len(STEPS)))
    draw.rounded_rectangle([bar_x, bar_y, bar_x + fill_w, bar_y + 12], radius=6, fill=(245, 180, 60, 255))

    return img


def make_outro_slide():
    img = BASE_BG.copy()
    draw = ImageDraw.Draw(img, "RGBA")

    logo = Image.open(os.path.join(os.getcwd(), "assets", "logo.png")).convert("RGBA")
    logo = logo.resize((280, 280), Image.Resampling.LANCZOS)
    img.paste(logo, ((W - 280) // 2, 470), logo)

    f_title = ImageFont.truetype(FONT_BOLD, 68)
    f_sub = ImageFont.truetype(FONT_REG, 38)
    f_cta = ImageFont.truetype(FONT_BOLD, 38)

    draw_centered_text(draw, 810, "Start Collecting Today!", f_title, (255, 255, 255))
    draw_centered_text(draw, 910, "Scan the QR at our counter on every visit", f_sub, (215, 202, 188))

    # CTA Box
    cw = 760
    cx = (W - cw) // 2
    draw.rounded_rectangle([cx, 1050, cx + cw, 1170], radius=58, fill=(245, 180, 60, 255))
    draw_centered_text(draw, 1084, "20% OFF  •  50% OFF  •  FREE GIFT", f_cta, (25, 16, 10))

    draw_centered_text(draw, 1310, "Sugar Cubes Hopes", ImageFont.truetype(FONT_BOLD, 44), (253, 218, 130))
    draw_centered_text(draw, 1380, "Digital Loyalty Pass • Available on Android & Web", ImageFont.truetype(FONT_REG, 32), (190, 178, 165))
    return img


def build_video():
    print("Rendering slides...")
    slides = []
    # (pil_image, duration_seconds)
    slides.append((make_intro_slide(), 2.6))
    for i, (fname, badge, title, sub) in enumerate(STEPS):
        print(f"  Rendering {badge}: {title}")
        slides.append((make_step_slide(i, fname, badge, title, sub), 3.0))
    slides.append((make_outro_slide(), 3.0))

    ffmpeg_exe = imageio_ffmpeg.get_ffmpeg_exe()
    cmd = [
        ffmpeg_exe,
        "-y",
        "-f", "rawvideo",
        "-vcodec", "rawvideo",
        "-s", f"{W}x{H}",
        "-pix_fmt", "rgb24",
        "-r", str(FPS),
        "-i", "-",
        "-c:v", "libx264",
        "-preset", "medium",
        "-crf", "18",
        "-pix_fmt", "yuv420p",
        "-movflags", "+faststart",
        OUT_WORKSPACE
    ]

    print("Encoding MP4 with ffmpeg...")
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stderr=subprocess.PIPE)

    fade_frames = int(0.35 * FPS)  # 0.35s smooth crossfade
    arrays = [np.asarray(im, dtype=np.uint8) for im, _ in slides]
    durations = [int(d * FPS) for _, d in slides]

    total_frames = 0
    for idx, (arr, n_frames) in enumerate(zip(arrays, durations)):
        if idx == 0:
            hold = n_frames
            raw = arr.tobytes()
            for _ in range(hold):
                proc.stdin.write(raw)
                total_frames += 1
        else:
            prev_arr = arrays[idx - 1]
            # Crossfade from prev_arr to arr
            for f in range(1, fade_frames + 1):
                alpha = f / fade_frames
                blended = ((1.0 - alpha) * prev_arr + alpha * arr).astype(np.uint8)
                proc.stdin.write(blended.tobytes())
                total_frames += 1
            # Hold current slide
            hold = max(1, n_frames - fade_frames)
            raw = arr.tobytes()
            for _ in range(hold):
                proc.stdin.write(raw)
                total_frames += 1

    proc.stdin.close()
    stderr_out = proc.stderr.read().decode("utf-8", errors="ignore")
    ret = proc.wait()
    if ret != 0:
        print("FFmpeg error:", stderr_out)
        raise RuntimeError(f"FFmpeg exited with code {ret}")

    # Copy to artifact directory too
    with open(OUT_WORKSPACE, "rb") as src, open(OUT_ARTIFACT, "wb") as dst:
        dst.write(src.read())

    size_mb = os.path.getsize(OUT_WORKSPACE) / (1024 * 1024)
    duration_sec = total_frames / FPS
    print(f"Video created successfully!")
    print(f"  Workspace: {OUT_WORKSPACE} ({size_mb:.2f} MB, {duration_sec:.1f}s)")
    print(f"  Artifact : {OUT_ARTIFACT}")


if __name__ == "__main__":
    build_video()
