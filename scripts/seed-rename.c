#include <stdio.h>

int main(int argc, char *argv[]) {
    if (argc != 3) {
        fputs("usage: seed-rename <source> <destination>\n", stderr);
        return 2;
    }
    if (renamex_np(argv[1], argv[2], RENAME_EXCL) == 0) {
        return 0;
    }
    perror(argv[2]);
    return 1;
}
