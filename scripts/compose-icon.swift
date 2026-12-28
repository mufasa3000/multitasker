// Shapes one PNG icon from the full-bleed artwork: scales it into a rounded square on a
// transparent canvas, optionally with the macOS app icon drop shadow. Used by render-icons.sh.
// Usage: compose-icon <artwork.png> <out.png> <size> <inset> <radius> <shadow: 0|1>
// inset and radius are fractions of size (a macOS app icon: 100/1024 and 185/1024).
import AppKit

let args = CommandLine.arguments
guard args.count == 7, let size = Int(args[3]), let inset = Double(args[4]),
  let radius = Double(args[5]), let art = NSImage(contentsOfFile: args[1]),
  let rep = NSBitmapImageRep(
    bitmapDataPlanes: nil, pixelsWide: size, pixelsHigh: size, bitsPerSample: 8,
    samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB,
    bytesPerRow: 0, bitsPerPixel: 0)
else {
  FileHandle.standardError.write(
    Data("usage: compose-icon <artwork.png> <out.png> <size> <inset> <radius> <shadow: 0|1>\n".utf8))
  exit(1)
}

let side = CGFloat(size)
rep.size = NSSize(width: side, height: side)
NSGraphicsContext.saveGraphicsState()
let graphics = NSGraphicsContext(bitmapImageRep: rep)!
NSGraphicsContext.current = graphics
graphics.imageInterpolation = .high
let ctx = graphics.cgContext

let body = NSRect(
  x: side * inset, y: side * inset, width: side * (1 - 2 * inset), height: side * (1 - 2 * inset))
if args[6] == "1" {
  ctx.setShadow(
    offset: CGSize(width: 0, height: -side * 12 / 1024), blur: side * 28 / 1024,
    color: CGColor(srgbRed: 30 / 255, green: 27 / 255, blue: 75 / 255, alpha: 0.3))
}
// The shadow falls from the clipped artwork as a whole.
ctx.beginTransparencyLayer(auxiliaryInfo: nil)
ctx.saveGState()
NSBezierPath(roundedRect: body, xRadius: side * radius, yRadius: side * radius).addClip()
art.draw(in: body, from: .zero, operation: .sourceOver, fraction: 1)
ctx.restoreGState()
ctx.endTransparencyLayer()
NSGraphicsContext.restoreGraphicsState()

guard let png = rep.representation(using: .png, properties: [:]) else { exit(1) }
try png.write(to: URL(fileURLWithPath: args[2]))
