/** Downloads POD photos as JPG files ("{base} - 1.jpg", ...). Each photo is redrawn on a canvas so the file is
 * always a real JPEG, whatever format the camera upload was. Needs the storage CORS that the PDF export
 * already relies on (crossOrigin images). */
export async function downloadPhotosAsJpg(urls: string[], baseName: string): Promise<number> {
  let saved = 0;
  for (let i = 0; i < urls.length; i++) {
    const blob = await toJpegBlob(urls[i]);
    if (!blob) continue;
    const name = urls.length > 1 ? `${baseName} - ${i + 1}.jpg` : `${baseName}.jpg`;
    const href = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = href;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(href), 30_000);
    saved++;
    // Browsers drop rapid back-to-back downloads; a short gap keeps every file.
    if (i < urls.length - 1) await new Promise((r) => setTimeout(r, 400));
  }
  return saved;
}

function toJpegBlob(url: string): Promise<Blob | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        const ctx = canvas.getContext("2d");
        if (!ctx) return resolve(null);
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0);
        canvas.toBlob((b) => resolve(b), "image/jpeg", 0.92);
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = url;
  });
}
