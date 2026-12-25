"""Reassemble the blog's WOFF2 subsets for Android's native font loader."""
import sys
from fontTools.merge import Merger

font = Merger().merge(sys.argv[2:])
font.flavor = None
font.save(sys.argv[1])
