# Machine learning with scikit-learn
Scripts for the scikit-learn MOOC (https://inria.github.io/scikit-learn-mooc/),
written by the scikit-learn developers at Inria. Setup made a virtual
environment in `.venv`, installed `requirements.txt` from PyPI into it and ran
`get_datasets.py`.
1. `.venv/bin/python check_setup.py` fits a first model and prints the
   scikit-learn version, 1.8, the one the MOOC is written for.
2. Each part of the course adds a script, such as `02_first_models.py`. Each
   `# %%` cell in it is one section: `.venv/bin/python 02_first_models.py`
   runs them all, `.venv/bin/python 02_first_models.py scaling` runs one.
3. The MOOC's code reads `../datasets/x.csv`; here the file is
   `datasets/x.csv`.
4. `matplotlibrc` makes matplotlib save plots instead of opening windows:
   call `plt.savefig("plots/name.png")` and open the file.
## The datasets
`get_datasets.py` downloads the CSV files the course uses from the MOOC's
repository at one fixed commit and checks each against `datasets.sha256`.
They are not part of this folder's files; their licences, from the MOOC's
`datasets/README.md`:
- adult census (`adult-census*.csv`): CC BY 4.0, Becker and Kohavi (1996),
  UCI Machine Learning Repository.
- blood transfusion: CC BY 4.0, Yeh (2008), UCI Machine Learning Repository.
- penguins (`penguins*.csv`): CC0 1.0, Horst, Hill and Gorman (2020),
  palmerpenguins.
- Ames housing (`ames_housing_no_missing.csv`, `house_prices.csv`): public
  domain, De Cock (2011).
Some MOOC pages use `fetch_california_housing()`, which downloads its data
on first use; pass `data_home="datasets"` to keep it in this folder.
