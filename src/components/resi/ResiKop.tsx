import gmsLogoMark from "../../assets/icon-mark.png";

/**
 * Kop eAWB di tengah atas resi: label eAWB, logo + "GMS Logistics", dan nama PT.
 * Dipakai di ResiDocument (PDF / download / link publik) dan header cetak Detail Resi, supaya ukurannya sama.
 * Lebar total dijaga < ~240px agar tidak menabrak QR AWB + nomor AWB di kiri (lebar A4 794px).
 */
export function ResiKop({ className = "" }: { className?: string }) {
  return (
    <div className={`pointer-events-none absolute left-1/2 top-0 -translate-x-1/2 flex-col items-center text-center ${className}`}>
      <p className="text-[9px] font-semibold tracking-[0.2em] text-slate-500">eAWB</p>
      <div className="mt-1 flex items-center gap-2">
        <img src={gmsLogoMark} alt="" className="h-9 w-9 object-contain" />
        <span className="whitespace-nowrap text-[21px] font-bold leading-none text-slate-900">GMS Logistics</span>
      </div>
      <p className="mt-1.5 whitespace-nowrap text-[12.5px] font-semibold text-slate-600">PT Gangsar Mitra Suatama</p>
      <p className="mt-0.5 whitespace-nowrap text-[10.5px] font-medium text-slate-500">gms-logistics.id</p>
    </div>
  );
}
