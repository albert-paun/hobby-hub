"""Part 1: a first look at the data (MOOC module "The predictive modeling
pipeline", First look at our dataset). Each # %% cell is one section.

Run every section with .venv/bin/python 01_exploration.py, or one with
.venv/bin/python 01_exploration.py load. The MOOC's code reads
"../datasets/x.csv"; here the file is "datasets/x.csv". Plots are saved to
plots/ (matplotlibrc sets a backend that opens no windows).
"""
# %%
import matplotlib.pyplot as plt
import pandas as pd
import seaborn as sns

from parts import run, saved


# %% load: the adult census
def load():
    """Read datasets/adult-census.csv with pandas. Print
    rows: <n>, columns: <n>, then each value of the "class" column and how
    many rows have it, one per line, as <value>: <count>."""
    raise NotImplementedError


# %% plots: histograms and a pair plot
def plots():
    """Save a histogram of every numeric column to plots/histograms.png
    (DataFrame.hist, then plt.savefig), and a seaborn pairplot of the first
    5,000 rows' age, education-num and hours-per-week, coloured by class, to
    plots/pairplot.png. End with saved("plots/histograms.png",
    "plots/pairplot.png")."""
    raise NotImplementedError


# %% penguins: Exercise M1.01
def penguins():
    """Read datasets/penguins_classification.csv. Print
    numeric features: <n>, then each species and its count as
    <species>: <count>, and save a pairplot coloured by species to
    plots/penguins.png, ending with saved("plots/penguins.png")."""
    raise NotImplementedError


if __name__ == "__main__":
    run({"load": load, "plots": plots, "penguins": penguins})
