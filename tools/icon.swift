// Run from the project root with: swift tools/icon.swift
import AppKit

let destination = URL(fileURLWithPath: ".build/Folio.iconset", isDirectory: true)
try FileManager.default.createDirectory(at: destination, withIntermediateDirectories: true)

let colorSpace = CGColorSpace(name: CGColorSpace.sRGB)!
func color(_ rgb: Int, alpha: CGFloat = 1) -> CGColor {
    let channels = [16, 8, 0].map { CGFloat((rgb >> $0) & 0xff) / 255 }
    return CGColor(colorSpace: colorSpace, components: channels + [alpha])!
}

// A soft continuous curve from the straight side to the top of each corner.
func tilePath(inset: CGFloat) -> CGPath {
    let path = CGMutablePath()
    let edge = 512 - inset, end = edge - 265
    let offsets: [(CGFloat, CGFloat)] = [
        (edge, end), (edge, end + 80), (edge, edge - 116), (edge - 58, edge - 58),
        (edge - 116, edge), (end + 80, edge), (end, edge),
    ]
    for quadrant in 0..<4 {
        let rotation = CGAffineTransform(translationX: 512, y: 512)
            .rotated(by: .pi * CGFloat(quadrant) / 2)
        let p = offsets.map { CGPoint(x: $0.0, y: $0.1).applying(rotation) }
        if quadrant == 0 { path.move(to: p[0]) } else { path.addLine(to: p[0]) }
        path.addCurve(to: p[3], control1: p[1], control2: p[2])
        path.addCurve(to: p[6], control1: p[4], control2: p[5])
    }
    path.closeSubpath()
    return path
}

func render(pixels: Int) -> Data {
    let c = CGContext(data: nil, width: pixels, height: pixels, bitsPerComponent: 8,
                      bytesPerRow: 0, space: colorSpace,
                      bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
    let scale = CGFloat(pixels) / 1024
    c.scaleBy(x: scale, y: scale)
    let tile = tilePath(inset: 100)
    c.saveGState()
    c.setShadow(offset: CGSize(width: 0, height: -17 * scale),
                blur: 29 * scale, color: color(0x342C1E, alpha: 0.23))
    c.setFillColor(color(0xF6F5F0))
    c.addPath(tile)
    c.fillPath()
    c.restoreGState()

    c.saveGState()
    c.addPath(tile)
    c.clip()
    let matte = CGGradient(colorsSpace: colorSpace,
                           colors: [color(0xFFFFFD), color(0xF7F6F1), color(0xEAE7E0)] as CFArray,
                           locations: [0, 0.42, 1])!
    c.drawLinearGradient(matte, start: CGPoint(x: 512, y: 924),
                         end: CGPoint(x: 512, y: 100), options: [])
    c.addPath(tilePath(inset: 110))
    c.setStrokeColor(color(0xFFFFFF, alpha: 0.72))
    c.setLineWidth(5)
    c.strokePath()
    c.restoreGState()
    c.addPath(tile)
    c.setLineWidth(3)
    c.setStrokeColor(color(0x645944, alpha: 0.22))
    c.strokePath()

    // Two offset leaves form the Folio monogram. The lower stroke curls
    // into a stem, with ample negative space around the orange full stop.
    c.translateBy(x: 0, y: 1024)
    c.scaleBy(x: 1, y: -1)
    let small = pixels <= 32
    let tiny = pixels == 16
    let ink = color(0x22221F)
    c.setFillColor(ink)
    let x: CGFloat = tiny ? 256 : 278
    let y: CGFloat = tiny ? 256 : 249
    let thickness: CGFloat = tiny ? 128 : (small ? 126 : 120)
    let gap: CGFloat = tiny ? 64 : (small ? 61 : 57)
    let wide: CGFloat = 768
    let short: CGFloat = tiny ? 640 : 642
    let bottom: CGFloat = tiny ? 768 : 775
    let bend: CGFloat = thickness
    func leaf(at top: CGFloat, to right: CGFloat, descender: Bool) {
        let p = CGMutablePath()
        p.move(to: CGPoint(x:x, y:top+bend))
        p.addCurve(to: CGPoint(x:x+bend, y:top), control1: CGPoint(x:x,y:top+bend*0.4), control2: CGPoint(x:x+bend*0.40,y:top))
        p.addLine(to: CGPoint(x:right,y:top))
        p.addCurve(to: CGPoint(x:right-bend,y:top+thickness), control1: CGPoint(x:right,y:top+thickness*0.58),control2: CGPoint(x:right-bend*0.43,y:top+thickness))
        if descender {
            let end = x + thickness * 1.08
            p.addLine(to: CGPoint(x:end,y:top+thickness))
            p.addLine(to: CGPoint(x:end,y:bottom-bend))
            p.addCurve(to: CGPoint(x:x,y:bottom), control1: CGPoint(x:end,y:bottom-bend*0.40),control2: CGPoint(x:x+(end-x)*0.60,y:bottom))
        }
        p.closeSubpath()
        c.addPath(p)
        c.fillPath()
    }
    leaf(at:y,to:wide,descender:false)
    leaf(at:y+thickness+gap,to:short,descender:true)
    let radius: CGFloat = tiny ? 89 : (small ? 85 : 80)
    let dot = CGPoint(x: tiny ? 672 : 675, y: tiny ? 672 : 683)
    c.setFillColor(color(0xFC7B15))
    c.fillEllipse(in:CGRect(x:dot.x-radius,y:dot.y-radius,width:2*radius,height:2*radius))
    return NSBitmapImageRep(cgImage: c.makeImage()!).representation(using: .png, properties: [:])!
}

for points in [16, 32, 128, 256, 512] {
    for density in [1, 2] {
        let suffix = density == 2 ? "@2x" : ""
        let filename = "icon_\(points)x\(points)\(suffix).png"
        try render(pixels: points * density).write(to: destination.appendingPathComponent(filename), options: .atomic)
    }
}
