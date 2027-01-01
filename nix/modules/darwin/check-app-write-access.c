#include <errno.h>
#include <fcntl.h>
#include <stdio.h>
#include <sys/stat.h>
#include <unistd.h>

int main(int argc, char *argv[]) {
    if (argc != 2)
        return 2;

    int bundle = open(argv[1], O_RDONLY | O_DIRECTORY | O_NOFOLLOW);
    if (bundle == -1) {
        perror("open bundle");
        return 1;
    }

    int contents = openat(bundle, "Contents", O_RDONLY | O_DIRECTORY | O_NOFOLLOW);
    if (contents == -1) {
        // An interrupted copy can leave no probe file. Let synchronization
        // repair or remove the incomplete bundle under the normal OS checks.
        if (errno == ENOENT)
            return 0;
        perror("open Contents");
        return 1;
    }

    struct stat info;
    if (fstatat(contents, "Info.plist", &info, AT_SYMLINK_NOFOLLOW) == -1) {
        if (errno == ENOENT)
            return 0;
        perror("stat Contents/Info.plist");
        return 1;
    }
    if (!S_ISREG(info.st_mode)) {
        fputs("Contents/Info.plist is not a regular file\n", stderr);
        return 1;
    }

    // Ask the kernel for write access without creating or truncating a file.
    int plist = openat(contents, "Info.plist", O_WRONLY | O_NOFOLLOW | O_NONBLOCK);
    if (plist == -1) {
        perror("open Contents/Info.plist for writing");
        return 1;
    }
    return close(plist) == 0 ? 0 : 1;
}
