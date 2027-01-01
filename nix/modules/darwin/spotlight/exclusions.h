#import <Foundation/Foundation.h>
#include <sys/stat.h>

typedef CFTypeRef (*CopyList)(void);
typedef int32_t (*SetExclusion)(CFStringRef, uint8_t);

static NSSet<NSString *> *readList(CopyList copyList) {
    id list = CFBridgingRelease(copyList());
    if (![list isKindOfClass:[NSArray class]]) return nil;
    for (id path in list) {
        if (![path isKindOfClass:[NSString class]] || ![path isAbsolutePath]) return nil;
    }
    return [NSSet setWithArray:list];
}

static int reconcile(NSArray<NSString *> *paths, CopyList copyList, SetExclusion add) {
    NSSet<NSString *> *current = readList(copyList);
    if (!current) {
        fputs("Cannot read Spotlight Search Privacy. Check System Settings.\n", stderr);
        return 2;
    }
    int status = 0;
    for (NSString *path in paths) {
        const char *name = path.fileSystemRepresentation;
        if ([current containsObject:path]) {
            printf("excluded: %s\n", name);
            continue;
        }
        if (!add) {
            printf("missing: %s\n", name);
            status = 1;
            continue;
        }

        struct stat info;
        if (lstat(name, &info) != 0) {
            if (errno != ENOENT) {
                perror(name);
                return 2;
            }
            printf("directory not found: %s\n", name);
            status = 1;
            continue;
        }
        char resolved[PATH_MAX];
        if (!S_ISDIR(info.st_mode) || !realpath(name, resolved) || strcmp(name, resolved) != 0) {
            fprintf(stderr, "Expected an existing directory without symlinks: %s\n", name);
            return 2;
        }
        for (NSString *entry in current) {
            if ([entry hasPrefix:[path stringByAppendingString:@"/"]] ||
                [path hasPrefix:[entry stringByAppendingString:@"/"]]) {
                fprintf(stderr, "Overlapping exclusion. Check System Settings: %s\n", name);
                return 2;
            }
        }
        int32_t result = add((__bridge CFStringRef)path, 1);
        NSSet<NSString *> *after = readList(copyList);
        if (result || ![after containsObject:path] || ![current isSubsetOfSet:after]) {
            fprintf(stderr, "Cannot verify addition and existing exclusions (status %d): %s\n", result, name);
            return 2;
        }
        printf("added: %s\n", name);
        current = after;
    }
    return status;
}
