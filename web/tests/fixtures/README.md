# Video fixtures

Made once with ffmpeg (`/usr/bin/ffmpeg`, 6.x) and kept in the tree; the app never needs ffmpeg. Used by
`tests/e2e/video-post.spec.ts` and `tests/e2e/video-recovery.spec.ts`.

- `clip-720p.webm`: 6 s, 1280x720, 30 fps, a moving test picture with the frame number drawn on it, and a 440 Hz
  tone; VP9 and Opus. Its ladder is 360 and 720 lines.

  ```sh
  /usr/bin/ffmpeg -y -f lavfi -i "testsrc2=size=1280x720:rate=30:duration=6" \
    -f lavfi -i "sine=frequency=440:sample_rate=48000:duration=6" \
    -vf "drawtext=text='%{eif\:n\:d}':x=40:y=40:fontsize=96:fontcolor=white:box=1:boxcolor=black" \
    -c:v libvpx-vp9 -b:v 300k -deadline good -cpu-used 4 -row-mt 1 -g 60 \
    -c:a libopus -b:a 48k -shortest clip-720p.webm
  ```

- `clip-original.mp4`: 3 s, 640x360, 30 fps, H.264 (yuv420p, High) and AAC, with its header at the front; the file a
  browser that cannot prepare videos posts as it is.

  ```sh
  /usr/bin/ffmpeg -y -f lavfi -i "testsrc2=size=640x360:rate=30:duration=3" \
    -f lavfi -i "sine=frequency=440:sample_rate=48000:duration=3" \
    -c:v libx264 -pix_fmt yuv420p -profile:v high -b:v 300k -c:a aac -b:a 64k \
    -movflags +faststart -shortest clip-original.mp4
  ```

- `clip-60fps-odd.webm`: 123 frames (2.05 s) at 60 fps, 1280x720, VP9, no sound. Its ladder is 360 lines at 30 fps
  (every second frame) and 720 at 60, and its frame count is odd: every size must still end on the same moment.

  ```sh
  /usr/bin/ffmpeg -y -f lavfi -i "testsrc2=size=1280x720:rate=60" -frames:v 123 \
    -c:v libvpx-vp9 -b:v 400k -deadline good -cpu-used 4 -row-mt 1 -g 120 clip-60fps-odd.webm
  ```
