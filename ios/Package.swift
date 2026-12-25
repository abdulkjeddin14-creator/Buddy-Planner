// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "BuddyPlannerAPI",
    platforms: [.iOS(.v16), .macOS(.v13)],
    products: [.library(name: "BuddyPlannerAPI", targets: ["BuddyPlannerAPI"])],
    targets: [
        .target(name: "BuddyPlannerAPI"),
        .executableTarget(name: "BuddyPlannerAPIChecks", dependencies: ["BuddyPlannerAPI"])
    ]
)
