# Third-party notices

Sequence Studio contains the following third-party material, and uses the following tools only as test oracles. Nothing
listed under "Only used by the tests" is shipped in the program.

## Contained in the program

### JTT and WAG exchangeabilities and amino-acid frequencies

`packages/domain/src/analysis/protein-model-data.ts` holds the published exchangeability matrices and equilibrium
frequencies of two empirical protein substitution models, used for the maximum-likelihood protein distances
(`packages/domain/src/analysis/protein-models.ts`).

* **JTT:** Jones DT, Taylor WR, Thornton JM (1992) The rapid generation of mutation data matrices from protein
  sequences. *Computer Applications in the Biosciences* 8:275-282. doi:10.1093/bioinformatics/8.3.275
* **WAG:** Whelan S, Goldman N (2001) A general empirical model of protein evolution derived from multiple protein
  families using a maximum-likelihood approach. *Molecular Biology and Evolution* 18:691-699.
  doi:10.1093/oxfordjournals.molbev.a003851

The digits were taken from the file `pyvolve/empirical_matrices.py` of **pyvolve 1.1.0** (downloaded from PyPI; the
download is not part of this repository) by `packages/domain/test/oracle/extract_protein_models.py`, which writes the TypeScript
file and can be run again to give the same file. pyvolve is distributed under the following licence, whose notice is kept here
as it requires:

```
Pyvolve License Agreement

Copyright (c) 2015, Stephanie J. Spielman
All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice, this
   list of conditions and the following disclaimer.
2. Redistributions in binary form must reproduce the above copyright notice,
   this list of conditions and the following disclaimer in the documentation
   and/or other materials provided with the distribution.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND
ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT OWNER OR CONTRIBUTORS BE LIABLE FOR
ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES
(INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES;
LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND
ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
(INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS
SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.

The views and conclusions contained in the software and documentation are those
of the authors and should not be interpreted as representing official policies,
either expressed or implied, of the FreeBSD Project.
```

The numbers themselves are the published ones; they were checked against the rate matrices that IQ-TREE 2.0.7 prints for
the same models (all 400 entries of each, within the six decimals it prints) before being used (`docs/update-2.1/evidence.md`,
EV-U87). The matrices of IQ-TREE and of PAML were **not** copied.

## Only used by the tests (not shipped, not copied)

* **IQ-TREE** (GPL-2.0; Minh et al. 2020, *Molecular Biology and Evolution* 37:1530-1534): the program the person installs for
  maximum-likelihood trees (EV-U84), and the reference that the protein distances and matrices are compared with (EV-U87). It
  is run as a separate program; none of its code or data is in Sequence Studio. On the Windows runner a CI step downloads it for
  the tests only.
* **Biopython**, **dendropy**, **SciPy**, **NumPy**, **Pillow**: Python packages used to make and read the oracle files and to
  read written files back. They are not shipped. The oracle files committed under `packages/*/test/oracle/` hold the numbers
  that these tools gave for inputs generated for the tests.
* **BLAST+**, **cutadapt**, **fastp**: used by the tests as references, as described in `docs/update-2.1/evidence.md`; none is shipped.
* **Staden io_lib** (`scf_dump`, `convert_trace`, `scf_update`; BSD-style and LGPL parts): used by the SCF tests as an independent reader and as an independent *writer* of SCF files made from real ABI traces (EV-U72, EV-U88). It is run as a separate program; none of its code is in Sequence Studio and the files it writes are made in a temporary folder and removed.
* **BioPerl test data** (`t/data` of the BioPerl distribution; Artistic and GPL licences) and the **Bio-SCF** distribution's `test.scf` (Artistic licence): real SCF files (EV-U72, EV-U88), real GCG PileUp MSF files `cysprot.msf`, `cysprot1a.msf`, `cysprot1b.msf`, `testaln.msf` (EV-U90) and `testaln.stockholm` (EV-U91). They are read from a folder named by an environment variable (`SEQSTUDIO_SCF_DIR`, `SEQSTUDIO_BIOPERL_DIR`) and are **not** stored in the repository, not shipped and not copied; the tests skip when the folder is not set.
* **Biopython test files** (`Tests/` of the Biopython 1.89 source distribution; Biopython licence or BSD 3-clause): real ABI, GenBank, EMBL, Stockholm, Clustal and other files used the same way; not stored in the repository.
