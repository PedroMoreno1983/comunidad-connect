/**
 * Prepara en el navegador la boleta que se va a leer. Un PDF se envía tal
 * cual (hasta 3 MB). Una foto grande se achica a JPG para caber en el límite
 * de la petición (4,5 MB en Vercel). HEIC se convierte si el teléfono puede
 * mostrarla; si no, se envía el archivo y el servidor lo lee.
 */

const PDF_LIMIT = 3 * 1024 * 1024;
const IMAGE_LIMIT = 4 * 1024 * 1024;

function loadImage(file: Blob): Promise<HTMLImageElement> {
    return new Promise((resolve, reject) => {
        const url = URL.createObjectURL(file);
        const image = new window.Image();
        image.onload = () => { URL.revokeObjectURL(url); resolve(image); };
        image.onerror = () => { URL.revokeObjectURL(url); reject(new Error('No pude abrir la foto.')); };
        image.src = url;
    });
}

async function compressToJpeg(file: Blob): Promise<Blob> {
    const image = await loadImage(file);
    let side = 1600;
    for (let attempt = 0; attempt < 5; attempt++) {
        const scale = Math.min(1, side / Math.max(image.naturalWidth, image.naturalHeight));
        const width = Math.max(1, Math.round(image.naturalWidth * scale));
        const height = Math.max(1, Math.round(image.naturalHeight * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext('2d');
        if (!context) throw new Error('Tu navegador no pudo preparar la foto.');
        context.fillStyle = '#ffffff';
        context.fillRect(0, 0, width, height);
        context.drawImage(image, 0, 0, width, height);
        const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.82));
        if (blob && blob.size <= IMAGE_LIMIT) return blob;
        side = Math.round(side * 0.75);
    }
    throw new Error('La foto es muy pesada. Prueba con una más chica.');
}

export async function prepareBillUpload(file: File): Promise<File> {
    const name = file.name.toLowerCase();
    const isPdf = file.type === 'application/pdf' || name.endsWith('.pdf');
    if (isPdf) {
        if (file.size > PDF_LIMIT) throw new Error('El PDF debe pesar hasta 3 MB.');
        return file;
    }
    const isImage = /image\/(jpeg|png|heic|heif)/.test(file.type) || /\.(jpe?g|png|heic|heif)$/.test(name);
    if (!isImage) throw new Error('Sube un PDF o una foto JPG, PNG o HEIC.');
    if (file.size <= 1_500_000 && (file.type === 'image/jpeg' || file.type === 'image/png')) return file;
    try {
        const jpeg = await compressToJpeg(file);
        const base = file.name.replace(/\.[^.]+$/, '') || 'boleta';
        return new File([jpeg], `${base}.jpg`, { type: 'image/jpeg' });
    } catch {
        if (file.size <= IMAGE_LIMIT) return file;
        throw new Error('La foto es muy pesada. En el teléfono, compártela como JPG.');
    }
}
