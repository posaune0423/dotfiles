#import "exclusions.h"
#undef NDEBUG
#include <assert.h>
#include <unistd.h>

static NSArray *entries;
static int writes;

static CFTypeRef snapshot(void) {
    return CFBridgingRetain(entries);
}

static CFTypeRef delayedSnapshot(void) {
    static int reads;
    switch (++reads) {
        case 1: return NULL; // Initial read.
        case 3: return NULL; // First read after the addition.
        case 4: return CFBridgingRetain(@[ @"/prior" ]); // Still stale.
        default: return snapshot();
    }
}

static int32_t append(CFStringRef path, uint8_t exclude) {
    assert(exclude == 1);
    writes++;
    entries = [entries arrayByAddingObject:(__bridge NSString *)path];
    return 0;
}

static int32_t replace(CFStringRef path, uint8_t exclude) {
    entries = @[];
    return append(path, exclude);
}

static int32_t acceptWithoutAdding(CFStringRef path, uint8_t exclude) {
    assert(path && exclude == 1);
    writes++;
    return 0;
}

int main(void) {
    @autoreleasepool {
        NSString *root = NSFileManager.defaultManager.currentDirectoryPath;
        NSString *path = [root stringByAppendingPathComponent:@"test folder"];
        assert(mkdir(path.fileSystemRepresentation, 0700) == 0);
        entries = @[ @"/prior" ];
        assert(reconcile(@[path], snapshot, NULL) == 1);
        NSString *missing = [root stringByAppendingPathComponent:@"missing"];
        NSArray *targets = @[missing, path];
        assert(reconcile(targets, snapshot, append) == 1);
        assert(![NSFileManager.defaultManager fileExistsAtPath:missing]);
        assert(reconcile(@[path], snapshot, append) == 0);
        assert(writes == 1 && [entries containsObject:@"/prior"]);
        entries = nil;
        assert(reconcile(@[path], snapshot, append) == 2);
        entries = @[ @"/prior" ];
        NSString *link = [root stringByAppendingPathComponent:@"link"];
        assert(symlink(path.fileSystemRepresentation, link.fileSystemRepresentation) == 0);
        assert(reconcile(@[link], snapshot, append) == 2);
        assert(reconcile(@[root], snapshot, append) == 0);
        assert(reconcile(@[path], snapshot, append) == 2);
        assert(writes == 2);
        entries = @[ @"/prior" ];
        assert(reconcile(@[path], snapshot, replace) == 2);

        entries = @[ @"/prior" ];
        writes = 0;
        assert(reconcile(@[path], snapshot, acceptWithoutAdding) == 2);
        assert(writes == 1);

        writes = 0;
        assert(reconcile(@[path], delayedSnapshot, append) == 0);
        assert(writes == 1 && [entries containsObject:path]);
    }
}
