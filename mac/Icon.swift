// Render original artwork at all required icon sizes using macOS system libraries.
import AppKit

let destination = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
let space = CGColorSpace(name: CGColorSpace.sRGB)!

func color(_ hex: Int, _ alpha: CGFloat = 1) -> CGColor {
    CGColor(srgbRed: CGFloat((hex >> 16) & 255) / 255,
            green: CGFloat((hex >> 8) & 255) / 255, blue: CGFloat(hex & 255) / 255, alpha: alpha)
}

let spade = CGMutablePath()
spade.move(to: CGPoint(x: 512, y: 829))
spade.addCurve(to: CGPoint(x: 234, y: 464), control1: CGPoint(x: 445, y: 717), control2: CGPoint(x: 234, y: 622))
spade.addCurve(to: CGPoint(x: 469, y: 369), control1: CGPoint(x: 234, y: 321), control2: CGPoint(x: 376, y: 280))
spade.addQuadCurve(to: CGPoint(x: 383, y: 219), control: CGPoint(x: 458, y: 264))
spade.addQuadCurve(to: CGPoint(x: 641, y: 219), control: CGPoint(x: 512, y: 235))
spade.addQuadCurve(to: CGPoint(x: 555, y: 369), control: CGPoint(x: 566, y: 264))
spade.addCurve(to: CGPoint(x: 790, y: 464), control1: CGPoint(x: 648, y: 280), control2: CGPoint(x: 790, y: 321))
spade.addCurve(to: CGPoint(x: 512, y: 829), control1: CGPoint(x: 790, y: 622), control2: CGPoint(x: 579, y: 717))
spade.closeSubpath()

let star = CGMutablePath()
star.move(to: CGPoint(x: 512, y: 690))
star.addQuadCurve(to: CGPoint(x: 634, y: 531), control: CGPoint(x: 533, y: 552))
star.addQuadCurve(to: CGPoint(x: 512, y: 372), control: CGPoint(x: 533, y: 510))
star.addQuadCurve(to: CGPoint(x: 390, y: 531), control: CGPoint(x: 491, y: 510))
star.addQuadCurve(to: CGPoint(x: 512, y: 690), control: CGPoint(x: 491, y: 552))
star.closeSubpath()
spade.addPath(star)

func drawIcon(_ pixels: Int) -> Data {
    let context = CGContext(data: nil, width: pixels, height: pixels, bitsPerComponent: 8,
                            bytesPerRow: 0, space: space, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
    let scale = CGFloat(pixels) / 1024
    context.scaleBy(x: scale, y: scale)
    let rect = CGRect(x: 100, y: 100, width: 824, height: 824)
    let base = CGPath(roundedRect: rect, cornerWidth: 185, cornerHeight: 185, transform: nil)
    context.saveGState()
    context.setShadow(offset: CGSize(width: 0, height: -12 * scale), blur: 22 * scale, color: color(0, 0.5))
    context.addPath(base)
    context.fillPath()
    context.restoreGState()

    context.addPath(base)
    context.clip()
    let felt = CGGradient(colorsSpace: space,
                          colors: [color(0x199482), color(0x075351), color(0x021A21)] as CFArray,
                          locations: nil)!
    let center = CGPoint(x: 356, y: 855)
    context.drawRadialGradient(felt, startCenter: center, startRadius: 5, endCenter: center,
                               endRadius: 861, options: [.drawsBeforeStartLocation, .drawsAfterEndLocation])
    if pixels > 32 {
        context.addPath(base)
        context.setStrokeColor(color(0xFFF8CC, 0.4))
        context.setLineWidth(11)
        context.strokePath()
        context.addPath(CGPath(roundedRect: rect.insetBy(dx: 40, dy: 40), cornerWidth: 149, cornerHeight: 149, transform: nil))
        context.setStrokeColor(color(0xFFE5AD, 0.7))
        context.setLineWidth(6)
        context.strokePath()
    }
    context.saveGState()
    context.setShadow(offset: CGSize(width: 0, height: -11 * scale), blur: 12 * scale, color: color(0x001519, 0.8))
    context.setFillColor(color(0x9D5D21))
    context.translateBy(x: 0, y: -9)
    context.addPath(spade)
    context.fillPath(using: .evenOdd)
    context.restoreGState()
    context.addPath(spade)
    context.clip(using: .evenOdd)
    let gold = CGGradient(colorsSpace: space,
                          colors: [color(0xFFDEA0), color(0xFFF4C9), color(0xF2C073), color(0xFFE7B2)] as CFArray,
                          locations: [0, 0.31, 0.72, 1])!
    context.drawLinearGradient(gold, start: CGPoint(x: 348, y: 800), end: CGPoint(x: 656, y: 246),
                               options: [.drawsBeforeStartLocation, .drawsAfterEndLocation])
    context.addPath(spade)
    context.setStrokeColor(color(0xFFF5D4, 0.8))
    context.setLineWidth(8)
    context.strokePath()
    return NSBitmapImageRep(cgImage: context.makeImage()!).representation(using: .png, properties: [:])!
}

for size in [16, 32, 128, 256, 512] {
    for scale in [1, 2] {
        let name = "icon_\(size)x\(size)" + (scale == 2 ? "@2x" : "") + ".png"
        try drawIcon(size * scale).write(to: destination.appendingPathComponent(name))
    }
}
