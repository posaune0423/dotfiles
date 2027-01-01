#import "exclusions.h"
#include <dlfcn.h>
#include <unistd.h>

int main(void) {
    @autoreleasepool {
        NSArray<NSString *> *args = NSProcessInfo.processInfo.arguments;
        if (args.count < 4 || getuid() == 0 || ![args[2] isEqualToString:NSHomeDirectory()]) {
            fputs("Run as the configured user without sudo.\n", stderr);
            return 2;
        }
        BOOL apply = [args[1] isEqualToString:@"apply"];
        if (!apply && ![args[1] isEqualToString:@"check"]) return 2;

        // Private CoreServices SPI, as used by https://github.com/mattt/mdexclude.
        void *handle = dlopen("/System/Library/Frameworks/CoreServices.framework/CoreServices", RTLD_NOW);
        CopyList copyList = handle ? dlsym(handle, "_MDCopyExclusionList") : NULL;
        SetExclusion add = handle && apply ? dlsym(handle, "_MDSetExclusion") : NULL;
        if (!copyList || (apply && !add)) {
            fputs("Spotlight API unavailable. Use System Settings > Spotlight > Search Privacy.\n", stderr);
            return 2;
        }

        NSMutableArray *paths = [NSMutableArray array];
        for (NSUInteger i = 3; i < args.count; i++) {
            [paths addObject:[args[2] stringByAppendingPathComponent:args[i]]];
        }
        return reconcile(paths, copyList, add);
    }
}
